//! File exports streamed from ClickHouse straight into the response; ClickHouse formats
//! the output itself, so the server never holds a table in memory, whatever the range.
//!
//! - [`machine`]: one machine's measurements and targets as one wide table (graph pages,
//!   and per machine from the storage page).
//! - [`database`]: what the database holds in a range, and the remaining tables (system
//!   journal, events, markers, config and state records) row by row (storage page).
//!
//! Both build a query and hand it to [`stream_response`].

pub mod database;
pub mod machine;

use axum::body::Body;
use axum::body::Bytes;
use axum::http::Response;
use axum::http::StatusCode;
use axum::http::header;
use axum::response::Response as AxumResponse;
use clickhouse::query::BytesCursor;
use clickhouse::query::Query;
use serde::Deserialize;

use crate::api::legacy::response_util::ResponseUtil;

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

/// `Err` unless `[from, to)` (Unix ms) is a non-empty range.
fn check_range(from: i64, to: i64) -> Result<(), &'static str> {
    if to <= from {
        return Err("`to` must be greater than `from`");
    }
    Ok(())
}

/// The requested IANA time zone of the time column, UTC if none.
fn timezone(requested: &Option<String>) -> &str {
    requested.as_deref().unwrap_or("UTC")
}

/// Runs `query` and streams its output as `format`. The first chunk is read before
/// answering, so a bad query (unknown time zone, …) is still reported as an error
/// instead of a truncated file.
async fn stream_response(query: Query, format: Format) -> AxumResponse {
    // Empty CSV cells instead of `\N`, which spreadsheets show literally.
    let query = query.with_setting("format_csv_null_representation", "");
    let mut cursor = match query.fetch_bytes(format.clickhouse_format()) {
        Ok(cursor) => cursor,
        Err(e) => return export_error(e),
    };
    let first = match cursor.next().await {
        Ok(first) => first,
        Err(e) => return export_error(e),
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, format.content_type())
        .body(stream_body(cursor, first))
        .unwrap()
}

fn export_error(e: clickhouse::error::Error) -> AxumResponse {
    tracing::error!(error = %e, "export query failed");
    ResponseUtil::error(&format!("export failed: {e}"))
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
                    tracing::error!(error = %e, "export stream failed");
                    Some((Err(std::io::Error::other(e.to_string())), (None, None)))
                }
            }
        });
    Body::from_stream(stream)
}
