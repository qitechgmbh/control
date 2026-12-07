//! `POST /api/v1/machine/history/export`: measurement history of a time range as one
//! wide table (CSV or Parquet), streamed from ClickHouse straight into the response.
//!
//! One row per sample time (measurements of one runtime tick share a timestamp) or, with
//! `bucket_ms`, one row per epoch-aligned bucket with mean, min and max per measurement.
//! Targets (config properties) become step columns: the accepted value in effect at the
//! row's time. ClickHouse formats the output itself, so the server never holds the table
//! in memory, whatever the range.

use std::collections::HashMap;
use std::collections::HashSet;

use axum::Json;
use axum::body::Body;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::Response;
use axum::http::StatusCode;
use axum::http::header;
use axum::response::Response as AxumResponse;
use clickhouse::query::BytesCursor;
use clickhouse::query::Query;
use clickhouse::sql::Identifier;
use qitech_framework::MachineInstanceIdentification;
use serde::Deserialize;

use super::history::MAX_NAMES;
use super::history::Series;
use super::history::fetch_targets;
use crate::api::legacy::LegacyApiState;
use crate::api::legacy::response_util::ResponseUtil;
use crate::api::legacy::types::LegacyMachineIdentificationUnique;

/// Smallest bucket width accepted (finer than the runtime tick makes no sense).
const MIN_BUCKET_MS: i64 = 10;

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Csv,
    Parquet,
}

impl Format {
    fn clickhouse_format(self) -> &'static str {
        match self {
            Format::Csv => "CSVWithNames",
            Format::Parquet => "Parquet",
        }
    }

    fn content_type(self) -> &'static str {
        match self {
            Format::Csv => "text/csv; charset=utf-8",
            Format::Parquet => "application/vnd.apache.parquet",
        }
    }
}

/// One exported column: a measurement or config path and its column header.
#[derive(Debug, Deserialize)]
pub struct Column {
    /// Measurement path (`heating.nozzle.temperature`) or config path (`screw.target_rpm`).
    pub name: String,
    /// Column header, e.g. `Nozzle Temperature [°C]`. Defaults to `name`.
    #[serde(default)]
    pub label: Option<String>,
    /// Factor applied to the stored value (e.g. 100 when the UI shows %).
    #[serde(default = "one")]
    pub scale: f64,
}

fn one() -> f64 {
    1.0
}

#[derive(Debug, Deserialize)]
pub struct Request {
    pub machine_identification_unique: LegacyMachineIdentificationUnique,
    pub measurements: Vec<Column>,
    #[serde(default)]
    pub targets: Vec<Column>,
    /// Range start, Unix ms (inclusive).
    pub from: i64,
    /// Range end, Unix ms (exclusive).
    pub to: i64,
    pub format: Format,
    /// Bucket width in ms; absent or 0 exports every raw sample.
    #[serde(default)]
    pub bucket_ms: Option<i64>,
    /// IANA time zone of the `Time` column, e.g. `Europe/Berlin`. Defaults to UTC.
    #[serde(default)]
    pub timezone: Option<String>,
}

pub async fn post(State(state): State<LegacyApiState>, Json(body): Json<Request>) -> AxumResponse {
    if let Err(message) = validate(&body) {
        return ResponseUtil::error(message);
    }

    let identity = MachineInstanceIdentification::from(body.machine_identification_unique).to_u64();

    let target_names: Vec<String> = body.targets.iter().map(|c| c.name.clone()).collect();
    let steps = match fetch_targets(&state.db, identity, &target_names, body.from, body.to).await {
        Ok(steps) => steps,
        Err(e) => return export_error(e),
    };

    let bucket_ms = bucket_width(&body);
    let labels = column_labels(&body, bucket_ms);
    let query = export_sql(&body, identity, bucket_ms, &steps, &labels)
        .into_query(&state.db)
        // Empty CSV cells instead of `\N`, which spreadsheets show literally.
        .with_setting("format_csv_null_representation", "");

    let mut cursor = match query.fetch_bytes(body.format.clickhouse_format()) {
        Ok(cursor) => cursor,
        Err(e) => return export_error(e),
    };
    // Read the first chunk before answering, so a bad query (unknown time zone, …) is
    // still reported as an error instead of a truncated file.
    let first = match cursor.next().await {
        Ok(first) => first,
        Err(e) => return export_error(e),
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, body.format.content_type())
        .body(stream_body(cursor, first))
        .unwrap()
}

fn validate(body: &Request) -> Result<(), &'static str> {
    if body.to <= body.from {
        return Err("`to` must be greater than `from`");
    }
    if body.measurements.is_empty() {
        return Err("no measurements requested");
    }
    if body.measurements.len() + body.targets.len() > MAX_NAMES {
        return Err("too many names requested");
    }
    if body
        .measurements
        .iter()
        .chain(&body.targets)
        .any(|c| !c.scale.is_finite())
    {
        return Err("`scale` must be finite");
    }
    Ok(())
}

/// Bucket width in ms, or `None` to export every raw sample.
fn bucket_width(body: &Request) -> Option<i64> {
    body.bucket_ms
        .filter(|b| *b > 0)
        .map(|b| b.max(MIN_BUCKET_MS))
}

fn export_error(e: clickhouse::error::Error) -> AxumResponse {
    tracing::error!(error = %e, "history export query failed");
    ResponseUtil::error(&format!("history export failed: {e}"))
}

/// One `?` argument of an [`ExportSql`].
enum Arg<'a> {
    Str(&'a str),
    F64(f64),
    I64(i64),
    U64(u64),
    Strs(&'a [String]),
    I64s(&'a [i64]),
    F64s(&'a [f64]),
    Ident(&'a str),
}

/// SQL assembled from fixed fragments. Each fragment is pushed together with the
/// arguments of its `?`s, so the SQL and its binds cannot drift apart.
#[derive(Default)]
struct ExportSql<'a> {
    sql: String,
    args: Vec<Arg<'a>>,
}

impl<'a> ExportSql<'a> {
    fn push<const N: usize>(&mut self, sql: &str, args: [Arg<'a>; N]) {
        debug_assert_eq!(sql.matches('?').count(), N, "one argument per `?` in {sql}");
        self.sql.push_str(sql);
        self.args.extend(args);
    }

    fn into_query(self, db: &clickhouse::Client) -> Query {
        let mut query = db.query(&self.sql);
        for arg in self.args {
            query = match arg {
                Arg::Str(v) => query.bind(v),
                Arg::F64(v) => query.bind(v),
                Arg::I64(v) => query.bind(v),
                Arg::U64(v) => query.bind(v),
                Arg::Strs(v) => query.bind(v),
                Arg::I64s(v) => query.bind(v),
                Arg::F64s(v) => query.bind(v),
                Arg::Ident(v) => query.bind(Identifier(v)),
            };
        }
        query
    }
}

/// The export as one wide table: time columns, one (raw) or four (bucketed) columns per
/// measurement, then one step column per target. Every value and column name is bound.
fn export_sql<'a>(
    body: &'a Request,
    identity: u64,
    bucket_ms: Option<i64>,
    steps: &'a HashMap<String, Series>,
    labels: &'a Labels,
) -> ExportSql<'a> {
    let mut sql = ExportSql::default();
    let mut label = labels.columns.iter().map(|l| Arg::Ident(l));
    let mut next_label = || label.next().expect("one label per column");

    sql.push(
        "SELECT toTimeZone(t_key, ?) AS ?, toUnixTimestamp64Milli(t_key) AS ?",
        [
            Arg::Str(body.timezone.as_deref().unwrap_or("UTC")),
            Arg::Ident(&labels.time),
            Arg::Ident(&labels.unix_ms),
        ],
    );

    for column in &body.measurements {
        let aggregates: &[&str] = if bucket_ms.is_some() {
            &["avgOrNullIf", "minOrNullIf", "maxOrNullIf"]
        } else {
            &["avgOrNullIf"]
        };
        for aggregate in aggregates {
            sql.push(
                &format!(", {aggregate}(v, name = ?) * ? AS ?"),
                [Arg::Str(&column.name), Arg::F64(column.scale), next_label()],
            );
        }
        if bucket_ms.is_some() {
            sql.push(
                ", countIf(name = ?) AS ?",
                [Arg::Str(&column.name), next_label()],
            );
        }
    }

    for target in &body.targets {
        match steps.get(&target.name).filter(|s| !s.t.is_empty()) {
            // Step value: the last change at or before the row's time, NULL before the first.
            Some(series) => sql.push(
                ", if(arrayCount(s -> s <= toUnixTimestamp64Milli(t_key), ?) = 0, NULL, \
                 toFloat64(arrayElement(?, arrayCount(s -> s <= toUnixTimestamp64Milli(t_key), ?))) * ?) AS ?",
                [
                    Arg::I64s(&series.t),
                    Arg::F64s(&series.v),
                    Arg::I64s(&series.t),
                    Arg::F64(target.scale),
                    next_label(),
                ],
            ),
            None => sql.push(", CAST(NULL, 'Nullable(Float64)') AS ?", [next_label()]),
        }
    }

    sql.push(
        " FROM (
            SELECT timestamp, name, assumeNotNull(value) AS v
            FROM machine_measurements
            WHERE identity = ?
              AND name IN ?
              AND timestamp >= fromUnixTimestamp64Milli(?)
              AND timestamp <  fromUnixTimestamp64Milli(?)
              AND value IS NOT NULL
              AND isFinite(assumeNotNull(value))
        )",
        [
            Arg::U64(identity),
            Arg::Strs(&labels.measurement_names),
            Arg::I64(body.from),
            Arg::I64(body.to),
        ],
    );

    match bucket_ms {
        Some(bucket_ms) => sql.push(
            " GROUP BY toStartOfInterval(timestamp, toIntervalMillisecond(?)) AS t_key ORDER BY t_key",
            [Arg::I64(bucket_ms)],
        ),
        None => sql.push(" GROUP BY timestamp AS t_key ORDER BY t_key", []),
    }

    sql
}

/// Streams the ClickHouse output, starting with the already read `first` chunk.
fn stream_body(cursor: BytesCursor, first: Option<Bytes>) -> Body {
    let stream =
        futures_util::stream::unfold((Some(cursor), first), |(cursor, pending)| async move {
            if let Some(chunk) = pending {
                return Some((Ok(chunk), (cursor, None)));
            }
            let mut cursor = cursor?;
            match cursor.next().await {
                Ok(Some(chunk)) => Some((Ok(chunk), (Some(cursor), None))),
                Ok(None) => None,
                Err(e) => {
                    tracing::error!(error = %e, "history export: stream failed");
                    Some((Err(std::io::Error::other(e.to_string())), (None, None)))
                }
            }
        });
    Body::from_stream(stream)
}

struct Labels {
    time: String,
    unix_ms: String,
    /// In SQL order: per measurement one (raw) or four (mean, min, max, samples) columns,
    /// then one per target.
    columns: Vec<String>,
    /// Measurement paths, in request order.
    measurement_names: Vec<String>,
}

/// Column headers, unique (ClickHouse rejects one alias for two expressions). With
/// buckets, the headers name the interval, so nobody mistakes a mean for a sample.
fn column_labels(body: &Request, bucket_ms: Option<i64>) -> Labels {
    let mut taken = HashSet::new();
    let mut unique = |wanted: String| -> String {
        let mut label = wanted.clone();
        let mut n = 2;
        while !taken.insert(label.clone()) {
            label = format!("{wanted} ({n})");
            n += 1;
        }
        label
    };

    let interval = bucket_ms.map(format_interval);
    let time = unique(match &interval {
        Some(_) => "Time (interval start)".to_string(),
        None => "Time".to_string(),
    });
    let unix_ms = unique("Unix ms".to_string());
    let mut columns = Vec::new();
    for column in &body.measurements {
        let base = column.label.clone().unwrap_or_else(|| column.name.clone());
        match &interval {
            Some(interval) => {
                columns.push(unique(format!("{base} (mean over {interval})")));
                columns.push(unique(format!("{base} (min over {interval})")));
                columns.push(unique(format!("{base} (max over {interval})")));
                columns.push(unique(format!("{base} (samples)")));
            }
            None => columns.push(unique(base)),
        }
    }
    for target in &body.targets {
        let base = target.label.clone().unwrap_or_else(|| target.name.clone());
        columns.push(unique(base));
    }
    Labels {
        time,
        unix_ms,
        columns,
        measurement_names: body.measurements.iter().map(|c| c.name.clone()).collect(),
    }
}

/// `1 s`, `10 s`, `1 min`, `250 ms`.
fn format_interval(ms: i64) -> String {
    if ms % 3_600_000 == 0 {
        format!("{} h", ms / 3_600_000)
    } else if ms % 60_000 == 0 {
        format!("{} min", ms / 60_000)
    } else if ms % 1_000 == 0 {
        format!("{} s", ms / 1_000)
    } else {
        format!("{ms} ms")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn column(name: &str, label: Option<&str>) -> Column {
        Column {
            name: name.to_string(),
            label: label.map(str::to_string),
            scale: 1.0,
        }
    }

    fn request(measurements: Vec<Column>, targets: Vec<Column>) -> Request {
        Request {
            machine_identification_unique: serde_json::from_str(
                r#"{"machine_identification":{"vendor":1,"machine":4},"serial":1}"#,
            )
            .unwrap(),
            measurements,
            targets,
            from: 0,
            to: 1,
            format: Format::Csv,
            bucket_ms: None,
            timezone: None,
        }
    }

    #[test]
    fn labels_are_unique() {
        let body = request(
            vec![
                column("a", Some("Temp")),
                column("b", Some("Temp")),
                column("c", Some("Time")),
            ],
            vec![column("t", None)],
        );
        let labels = column_labels(&body, None);
        assert_eq!(labels.time, "Time");
        assert_eq!(labels.columns, vec!["Temp", "Temp (2)", "Time (2)", "t"]);
    }

    #[test]
    fn bucketed_labels_have_stats() {
        let body = request(vec![column("a", Some("Temp"))], vec![]);
        let labels = column_labels(&body, Some(60_000));
        assert_eq!(labels.time, "Time (interval start)");
        assert_eq!(
            labels.columns,
            vec![
                "Temp (mean over 1 min)",
                "Temp (min over 1 min)",
                "Temp (max over 1 min)",
                "Temp (samples)"
            ]
        );
    }

    /// Every `?` has exactly one argument and every label is used, raw and bucketed, with
    /// and without target steps.
    #[test]
    fn export_sql_binds_every_placeholder() {
        let body = request(
            vec![column("a", None), column("b", None)],
            vec![column("x", None), column("y", None)],
        );
        let steps = HashMap::from([(
            "x".to_string(),
            Series {
                t: vec![0],
                v: vec![1.0],
            },
        )]);
        for bucket_ms in [None, Some(60_000)] {
            let labels = column_labels(&body, bucket_ms);
            let sql = export_sql(&body, 1, bucket_ms, &steps, &labels);
            assert_eq!(sql.sql.matches('?').count(), sql.args.len());
            let idents = sql
                .args
                .iter()
                .filter(|a| matches!(a, Arg::Ident(_)))
                .count();
            assert_eq!(idents, labels.columns.len() + 2);
        }
    }
}
