//! Copies the systemd journal of the whole system into `system_journal`, so the logs of
//! the last 30 days outlive journal rotation and can be exported with the machine data.
//!
//! Follows `journalctl --output=json`. After a restart it resumes after the newest stored
//! cursor; the first run imports what the journal still holds of the last 30 days. A
//! source may write a burst of `BURST_LINES` (a boot), then `LINES_PER_SECOND`; what an
//! error loop writes beyond that is replaced by summary lines, so it cannot flood the
//! database.

use std::collections::HashMap;
use std::process::Stdio;
use std::time::Duration;

use chrono::DateTime;
use chrono::Utc;
use serde::Deserialize;
use serde_json::Value;
use tokio::io::AsyncBufReadExt;
use tokio::io::BufReader;
use tokio::process::Command;

use super::Writer;
use super::tables::system_journal::Row;
use super::tables::system_journal::TABLE_NAME;

/// Lines a source may write at once before the rate limit applies.
const BURST_LINES: f64 = 5_000.0;
/// Lines per source and second stored after a burst; the rest becomes summary lines.
const LINES_PER_SECOND: f64 = 200.0;
/// How far back the very first run imports.
const FIRST_IMPORT_SINCE: &str = "-30d";
const RESTART_DELAY: Duration = Duration::from_secs(10);
/// How often buffered rows are flushed and dropped lines summarised.
const FLUSH_INTERVAL: Duration = Duration::from_millis(2_500);

/// Starts recording the journal in the background. Call after the migrations ran.
pub fn spawn(client: clickhouse::Client) {
    tokio::spawn(run(client));
}

async fn run(client: clickhouse::Client) {
    let mut writer = Writer::<Row>::new(&client, TABLE_NAME);
    let mut resume = match query_newest_entry(&client).await {
        Ok(newest) => newest,
        Err(e) => {
            tracing::warn!("system journal: could not read the newest entry, importing anew: {e}");
            None
        }
    };

    loop {
        match follow(&mut writer, &mut resume).await {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                tracing::info!("journalctl not found, the system journal is not recorded");
                return;
            }
            Err(e) => tracing::warn!("system journal: journalctl failed: {e}"),
            Ok(status) => {
                tracing::warn!("system journal: journalctl exited ({status})");
                // An unknown cursor (journal wiped) fails at once: continue by time instead.
                if !status.success()
                    && let Some(resume) = &mut resume
                {
                    resume.cursor = None;
                }
            }
        }
        tokio::time::sleep(RESTART_DELAY).await;
    }
}

/// Where a restarted `journalctl` continues: after the cursor, or (if that is unknown to
/// the journal) after the time of the last stored entry.
#[derive(Debug, PartialEq, Deserialize, clickhouse::Row)]
struct Resume {
    cursor: Option<String>,
    /// Unix µs of the last stored entry.
    micros: i64,
}

/// The newest stored entry, `None` while the table is empty.
async fn query_newest_entry(
    client: &clickhouse::Client,
) -> Result<Option<Resume>, clickhouse::error::Error> {
    client
        .query(
            "SELECT toNullable(cursor) AS cursor, toUnixTimestamp64Micro(timestamp) AS micros
             FROM system_journal
             ORDER BY timestamp DESC
             LIMIT 1",
        )
        .fetch_optional::<Resume>()
        .await
}

/// Runs `journalctl --follow` and writes every entry until it exits. `resume` tracks the
/// last entry read, so a restart continues right after it.
async fn follow(
    writer: &mut Writer<Row>,
    resume: &mut Option<Resume>,
) -> std::io::Result<std::process::ExitStatus> {
    let mut command = Command::new("journalctl");
    command.args([
        "--output=json",
        "--follow",
        "--no-pager",
        "--output-fields=PRIORITY,SYSLOG_IDENTIFIER,_SYSTEMD_UNIT,_PID,MESSAGE",
    ]);
    // Entries at or before this time were stored already (resuming by time repeats the
    // last second, which journalctl --since can't split).
    let mut skip_until = None;
    match resume {
        Some(Resume {
            cursor: Some(cursor),
            ..
        }) => command.arg(format!("--after-cursor={cursor}")),
        Some(Resume {
            cursor: None,
            micros,
        }) => {
            skip_until = Some(*micros);
            command.arg(format!("--since=@{}", micros.div_euclid(1_000_000)))
        }
        None => command.arg(format!("--since={FIRST_IMPORT_SINCE}")),
    };
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()?;
    let stdout = child.stdout.take().expect("stdout is piped");
    let mut lines = BufReader::new(stdout).lines();

    let mut limiter = RateLimiter::default();
    let mut flush = tokio::time::interval(FLUSH_INTERVAL);
    loop {
        tokio::select! {
            line = lines.next_line() => {
                let Some(line) = line? else {
                    return child.wait().await;
                };
                let Some(row) = parse_entry(&line) else {
                    continue;
                };
                let micros = row.timestamp.timestamp_micros();
                if skip_until.is_some_and(|until| micros <= until) {
                    continue;
                }
                *resume = Some(Resume {
                    cursor: Some(row.cursor.clone()),
                    micros,
                });
                for row in limiter.admit(row) {
                    writer.write(&row).await;
                }
                writer.commit().await;
            }
            _ = flush.tick() => {
                for row in limiter.summaries(Utc::now().timestamp_micros()) {
                    writer.write(&row).await;
                }
                writer.commit().await;
            }
        }
    }
}

/// One `journalctl --output=json` line as a row; `None` for lines without a time or cursor.
fn parse_entry(line: &str) -> Option<Row> {
    let entry: Value = serde_json::from_str(line).ok()?;
    let field = |name: &str| entry.get(name).and_then(field_text);

    let micros: i64 = field("__REALTIME_TIMESTAMP")?.parse().ok()?;
    Some(Row {
        timestamp: DateTime::from_timestamp_micros(micros)?,
        boot_id: field("_BOOT_ID").unwrap_or_default(),
        priority: field("PRIORITY").and_then(|p| p.parse().ok()).unwrap_or(6),
        unit: field("_SYSTEMD_UNIT").unwrap_or_default(),
        identifier: field("SYSLOG_IDENTIFIER").unwrap_or_default(),
        pid: field("_PID").and_then(|p| p.parse().ok()).unwrap_or(0),
        message: field("MESSAGE").unwrap_or_default(),
        cursor: field("__CURSOR")?,
    })
}

/// A journal field as text. journalctl writes binary values as byte arrays and a field
/// set several times as an array of its values.
fn field_text(value: &Value) -> Option<String> {
    match value {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Array(items) if items.iter().all(Value::is_u64) => {
            let bytes: Vec<u8> = items
                .iter()
                .filter_map(|b| b.as_u64().map(|b| b as u8))
                .collect();
            Some(String::from_utf8_lossy(&bytes).into_owned())
        }
        Value::Array(items) => Some(
            items
                .iter()
                .filter_map(field_text)
                .collect::<Vec<_>>()
                .join("\n"),
        ),
        _ => None,
    }
}

/// Caps the lines per source with a token bucket: up to `BURST_LINES` at once (a boot
/// writes hundreds of kernel lines in one second), then `LINES_PER_SECOND`. Time is the
/// entry's own, so the first import is limited the same way as live lines.
#[derive(Default)]
struct RateLimiter {
    buckets: HashMap<String, Bucket>,
}

struct Bucket {
    /// Lines the source may still write right now.
    tokens: f64,
    /// Unix µs up to which `tokens` is refilled.
    at: i64,
    dropped: u64,
    /// The last dropped entry; its time and cursor go into the summary line.
    last_dropped: Option<Row>,
}

impl RateLimiter {
    /// The rows to store for `row`: itself if the source has tokens left, after the
    /// summary of the lines it dropped before.
    fn admit(&mut self, row: Row) -> Vec<Row> {
        let now = row.timestamp.timestamp_micros();
        let bucket = self
            .buckets
            .entry(source_of(&row))
            .or_insert_with(|| Bucket {
                tokens: BURST_LINES,
                at: now,
                dropped: 0,
                last_dropped: None,
            });
        bucket.refill(now);

        let mut out = Vec::new();
        if bucket.tokens >= 1.0 {
            bucket.tokens -= 1.0;
            out.extend(bucket.summary());
            out.push(row);
        } else {
            bucket.dropped += 1;
            bucket.last_dropped = Some(row);
        }
        out
    }

    /// Summaries of every source that dropped lines since the last call, so a source
    /// that floods without pause still shows up. Forgets sources that were quiet long
    /// enough before `now` (Unix µs) to have a full bucket again.
    fn summaries(&mut self, now: i64) -> Vec<Row> {
        let mut out = Vec::new();
        self.buckets.retain(|_, bucket| {
            out.extend(bucket.summary());
            let full_at =
                bucket.at + ((BURST_LINES - bucket.tokens) / LINES_PER_SECOND * 1e6) as i64;
            full_at > now
        });
        out
    }
}

impl Bucket {
    fn refill(&mut self, now: i64) {
        if now <= self.at {
            return;
        }
        let seconds = (now - self.at) as f64 / 1e6;
        self.tokens = (self.tokens + seconds * LINES_PER_SECOND).min(BURST_LINES);
        self.at = now;
    }

    fn summary(&mut self) -> Option<Row> {
        let mut row = self.last_dropped.take()?;
        row.message = format!(
            "[{} lines from {} not stored: more than {LINES_PER_SECOND} per second after a burst of {BURST_LINES}]",
            std::mem::take(&mut self.dropped),
            source_of(&row),
        );
        Some(row)
    }
}

fn source_of(row: &Row) -> String {
    [&row.identifier, &row.unit]
        .into_iter()
        .find(|s| !s.is_empty())
        .cloned()
        .unwrap_or_else(|| "unknown".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_an_entry() {
        let line = r#"{"__CURSOR":"s=abc;i=1","__REALTIME_TIMESTAMP":"1700000000123456","_BOOT_ID":"b1","PRIORITY":"3","SYSLOG_IDENTIFIER":"qitech-control-server","_SYSTEMD_UNIT":"qitech-control-server.service","_PID":"42","MESSAGE":"EtherCAT lost"}"#;
        let row = parse_entry(line).unwrap();
        assert_eq!(row.timestamp.timestamp_micros(), 1_700_000_000_123_456);
        assert_eq!(row.priority, 3);
        assert_eq!(row.pid, 42);
        assert_eq!(row.identifier, "qitech-control-server");
        assert_eq!(row.message, "EtherCAT lost");
        assert_eq!(row.cursor, "s=abc;i=1");
    }

    #[test]
    fn reads_binary_and_repeated_fields() {
        assert_eq!(
            field_text(&serde_json::json!([104, 105])).as_deref(),
            Some("hi")
        );
        assert_eq!(
            field_text(&serde_json::json!(["a", "b"])).as_deref(),
            Some("a\nb")
        );
    }

    #[test]
    fn skips_entries_without_cursor() {
        assert!(parse_entry(r#"{"__REALTIME_TIMESTAMP":"1","MESSAGE":"x"}"#).is_none());
    }

    fn row(second: i64, n: u32) -> Row {
        Row {
            timestamp: DateTime::from_timestamp(second, n).unwrap(),
            boot_id: String::new(),
            priority: 3,
            unit: String::new(),
            identifier: "spam".to_string(),
            pid: 1,
            message: format!("line {n}"),
            cursor: format!("c{second}-{n}"),
        }
    }

    /// Lines stored of `count` lines `spacing_us` apart, starting at second 100.
    fn stored(limiter: &mut RateLimiter, count: u32, spacing_us: i64) -> usize {
        (0..count)
            .map(|n| {
                let mut r = row(100, 0);
                r.timestamp += chrono::Duration::microseconds(n as i64 * spacing_us);
                r.cursor = format!("c{n}");
                limiter
                    .admit(r)
                    .into_iter()
                    .filter(|r| !r.message.starts_with('['))
                    .count()
            })
            .sum()
    }

    #[test]
    fn a_boot_burst_is_stored_whole() {
        // ~700 kernel lines within one second, like the panel's boot
        let mut limiter = RateLimiter::default();
        assert_eq!(stored(&mut limiter, 700, 1_000), 700);
        assert!(limiter.summaries(i64::MAX).is_empty());
    }

    #[test]
    fn an_endless_loop_is_capped_after_the_burst() {
        // 1000 lines per second for 60 s: the burst, then 200 per second
        let mut limiter = RateLimiter::default();
        let kept = stored(&mut limiter, 60_000, 1_000);
        let expected = BURST_LINES + 60.0 * LINES_PER_SECOND;
        assert!(
            (kept as f64 - expected).abs() <= 2.0,
            "kept {kept}, expected {expected}"
        );

        let summary = limiter.summaries(0);
        assert_eq!(summary.len(), 1);
        assert!(
            summary[0].message.starts_with("[") && summary[0].message.contains("from spam"),
            "{}",
            summary[0].message
        );
        // the summary carries the last dropped line's cursor (one of the last few, as
        // every fifth line is stored), so a resume skips what it covers
        let n: u32 = summary[0].cursor[1..].parse().unwrap();
        assert!(n > 59_990, "{n}");
        // reported once
        assert!(limiter.summaries(0).is_empty());
    }

    #[test]
    fn drops_are_summarised_before_the_next_stored_line() {
        let mut limiter = RateLimiter::default();
        stored(&mut limiter, BURST_LINES as u32 + 10, 0);
        // a second later the source has tokens again
        let mut later = row(101, 0);
        later.message = "back".to_string();
        let out = limiter.admit(later);
        assert_eq!(out.len(), 2);
        assert!(
            out[0].message.starts_with("[10 lines from spam"),
            "{}",
            out[0].message
        );
        assert_eq!(out[1].message, "back");
    }

    /// Against a real ClickHouse, see `crate::test_db`.
    #[tokio::test]
    #[ignore]
    async fn stores_rows_and_resumes_from_the_newest_cursor() {
        let db = crate::test_db().await;
        assert_eq!(query_newest_entry(&db).await.unwrap(), None);

        // recent times: the 30 day TTL drops older rows right away
        let start = Utc::now().timestamp() - 60;
        let mut writer = Writer::<Row>::new(&db, TABLE_NAME);
        for n in 0..3 {
            let mut r = row(start + n, 0);
            r.timestamp += chrono::Duration::microseconds(123_456);
            writer.write(&r).await;
        }
        writer.inserter.force_commit().await.unwrap();

        assert_eq!(
            query_newest_entry(&db).await.unwrap(),
            Some(Resume {
                cursor: Some(format!("c{}-0", start + 2)),
                micros: (start + 2) * 1_000_000 + 123_456,
            })
        );
        let micros = db
            .query("SELECT toUnixTimestamp64Micro(timestamp) FROM system_journal ORDER BY timestamp LIMIT 1")
            .fetch_one::<i64>()
            .await
            .unwrap();
        assert_eq!(micros, start * 1_000_000 + 123_456);
    }

    #[test]
    fn quiet_sources_are_forgotten_once_their_bucket_is_full() {
        let mut limiter = RateLimiter::default();
        stored(&mut limiter, 1_000, 0);
        let at = 100 * 1_000_000;
        // 1000 tokens used: full again after 5 s
        limiter.summaries(at + 4_000_000);
        assert_eq!(limiter.buckets.len(), 1);
        limiter.summaries(at + 6_000_000);
        assert!(limiter.buckets.is_empty());
    }
}
