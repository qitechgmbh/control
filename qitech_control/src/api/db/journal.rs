//! Copies the systemd journal of the whole system into `system_journal`, so the logs of
//! the last 30 days outlive journal rotation and can be exported with the machine data.
//!
//! Follows `journalctl --output=json`. After a restart it resumes after the newest stored
//! cursor; the first run imports what the journal still holds of the last 30 days. A
//! source writing more than `MAX_LINES_PER_SECOND` lines in one second (an error loop)
//! gets the rest of that second replaced by one summary line, so it cannot flood the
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

/// Lines per source and second that are stored; the rest becomes one summary line.
const MAX_LINES_PER_SECOND: u32 = 200;
/// How far back the very first run imports.
const FIRST_IMPORT_SINCE: &str = "-30d";
const RESTART_DELAY: Duration = Duration::from_secs(10);
/// How often buffered rows are flushed and finished rate-limit windows summarised.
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
                for row in limiter.finished_windows(Utc::now().timestamp()) {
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

/// Caps the lines per source and second (by the entry's own time, so the first import
/// is limited the same way).
#[derive(Default)]
struct RateLimiter {
    windows: HashMap<String, Window>,
}

struct Window {
    /// Unix second the window counts.
    second: i64,
    lines: u32,
    dropped: u64,
    /// The last dropped entry; its time and cursor go into the summary line.
    last_dropped: Option<Row>,
}

impl RateLimiter {
    /// The rows to store for `row`: itself while under the limit, plus the summary of
    /// the source's previous second if that dropped lines.
    fn admit(&mut self, row: Row) -> Vec<Row> {
        let second = row.timestamp.timestamp();
        let source = source_of(&row);
        let window = self.windows.entry(source).or_insert(Window {
            second,
            lines: 0,
            dropped: 0,
            last_dropped: None,
        });

        let mut out = Vec::new();
        if window.second != second {
            out.extend(window.summary());
            *window = Window {
                second,
                lines: 0,
                dropped: 0,
                last_dropped: None,
            };
        }
        if window.lines < MAX_LINES_PER_SECOND {
            window.lines += 1;
            out.push(row);
        } else {
            window.dropped += 1;
            window.last_dropped = Some(row);
        }
        out
    }

    /// Summaries of the windows that ended before `now` (Unix s), which are forgotten.
    fn finished_windows(&mut self, now: i64) -> Vec<Row> {
        let mut out = Vec::new();
        self.windows.retain(|_, window| {
            if window.second >= now {
                return true;
            }
            out.extend(window.summary());
            false
        });
        out
    }
}

impl Window {
    fn summary(&mut self) -> Option<Row> {
        let mut row = self.last_dropped.take()?;
        row.message = format!(
            "[{} more lines from {} in this second not stored: more than {MAX_LINES_PER_SECOND} per second]",
            self.dropped,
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

    #[test]
    fn caps_a_flooding_source_and_summarises_it() {
        let mut limiter = RateLimiter::default();
        let stored: usize = (0..MAX_LINES_PER_SECOND + 50)
            .map(|n| limiter.admit(row(100, n)).len())
            .sum();
        assert_eq!(stored, MAX_LINES_PER_SECOND as usize);

        // the next second brings the summary of the previous one, then the line itself
        let next = limiter.admit(row(101, 0));
        assert_eq!(next.len(), 2);
        assert!(next[0].message.starts_with("[50 more lines from spam"));
        assert_eq!(
            next[0].cursor,
            format!("c100-{}", MAX_LINES_PER_SECOND + 49)
        );
        assert_eq!(next[1].message, "line 0");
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
    fn finished_windows_are_summarised_once() {
        let mut limiter = RateLimiter::default();
        for n in 0..MAX_LINES_PER_SECOND + 1 {
            limiter.admit(row(100, n));
        }
        assert!(limiter.finished_windows(100).is_empty());
        assert_eq!(limiter.finished_windows(101).len(), 1);
        assert!(limiter.finished_windows(102).is_empty());
    }
}
