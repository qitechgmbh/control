//! Whole-database export of the storage page.
//!
//! - `POST /api/v1/database/contents`: the machines with measurements in a range, with
//!   their measurement paths and numeric config paths. The UI exports each machine as one
//!   wide table through [`super::machine`].
//! - `POST /api/v1/database/export`: one of the remaining tables (system journal, events,
//!   markers, config and state records) for a range as CSV or Parquet, oldest row first.

use std::collections::BTreeMap;

use axum::Json;
use axum::extract::State;
use axum::response::Response as AxumResponse;
use clickhouse::query::Query;
use qitech_framework::MachineInstanceIdentification;
use serde::Deserialize;
use serde::Serialize;

use super::Format;
use super::check_range;
use super::stream_response;
use super::timezone;
use crate::api::legacy::LegacyApiState;
use crate::api::legacy::response_util::ResponseUtil;
use crate::api::legacy::types::LegacyMachineIdentificationUnique;
use crate::api::legacy::v1::history::CONFIG_ACCEPTED_SQL;
use crate::api::legacy::v1::history::CONFIG_VALUE_SQL;

/// Slot of the `p_1m` projection, which lists the measurement paths without raw rows.
const MINUTE_MS: i64 = 60_000;

#[derive(Debug, Deserialize)]
pub struct ContentsRequest {
    /// Range start, Unix ms (inclusive).
    pub from: i64,
    /// Range end, Unix ms (exclusive).
    pub to: i64,
}

#[derive(Debug, Serialize)]
pub struct MachineContents {
    pub machine_identification_unique: LegacyMachineIdentificationUnique,
    /// Measurement paths with samples in the range.
    pub measurements: Vec<String>,
    /// Config paths with a numeric value in effect in the range.
    pub targets: Vec<String>,
}

#[derive(Debug, Deserialize, clickhouse::Row)]
struct IdentityName {
    identity: u64,
    name: String,
}

pub async fn contents(
    State(state): State<LegacyApiState>,
    Json(body): Json<ContentsRequest>,
) -> AxumResponse {
    if let Err(message) = check_range(body.from, body.to) {
        return ResponseUtil::error(message);
    }
    match read_contents(&state.db, body.from, body.to).await {
        Ok(machines) => ResponseUtil::ok(machines),
        Err(e) => {
            tracing::error!(error = %e, "database contents query failed");
            ResponseUtil::error(&format!("database contents query failed: {e}"))
        }
    }
}

/// Machines with measurements in `[from, to)`, ordered by identity.
async fn read_contents(
    db: &clickhouse::Client,
    from: i64,
    to: i64,
) -> Result<Vec<MachineContents>, clickhouse::error::Error> {
    let mut machines: BTreeMap<u64, MachineContents> = BTreeMap::new();
    for row in query_measurement_names(db, from, to).await? {
        machines
            .entry(row.identity)
            .or_insert_with(|| MachineContents {
                machine_identification_unique: MachineInstanceIdentification::from_u64(
                    row.identity,
                )
                .into(),
                measurements: Vec::new(),
                targets: Vec::new(),
            })
            .measurements
            .push(row.name);
    }
    // Targets only matter next to measurements.
    for row in query_target_names(db, to).await? {
        if let Some(machine) = machines.get_mut(&row.identity) {
            machine.targets.push(row.name);
        }
    }
    Ok(machines.into_values().collect())
}

/// Measurement paths per machine with samples in `[from, to)` (widened to whole minutes).
/// The inner GROUP BY is answered by the `p_1m` projection, not the raw rows.
async fn query_measurement_names(
    db: &clickhouse::Client,
    from: i64,
    to: i64,
) -> Result<Vec<IdentityName>, clickhouse::error::Error> {
    db.query(
        "SELECT identity, CAST(name, 'String') AS name
         FROM (
             SELECT identity, name
             FROM machine_measurements
             WHERE intDiv(toUnixTimestamp64Milli(timestamp), 60000) >= ?
               AND intDiv(toUnixTimestamp64Milli(timestamp), 60000) < ?
             GROUP BY identity, name
         )
         ORDER BY identity, name",
    )
    .bind(from.div_euclid(MINUTE_MS))
    .bind((to + MINUTE_MS - 1).div_euclid(MINUTE_MS))
    .fetch_all::<IdentityName>()
    .await
}

/// Config paths per machine that got a numeric value before `to`.
async fn query_target_names(
    db: &clickhouse::Client,
    to: i64,
) -> Result<Vec<IdentityName>, clickhouse::error::Error> {
    db.query(&format!(
        "SELECT identity, CAST(name, 'String') AS name
         FROM (
             SELECT identity, name
             FROM machine_config_property_records
             WHERE timestamp < fromUnixTimestamp64Milli(?)
               AND {CONFIG_ACCEPTED_SQL}
               AND {CONFIG_VALUE_SQL} IS NOT NULL
             GROUP BY identity, name
         )
         ORDER BY identity, name"
    ))
    .bind(to)
    .fetch_all::<IdentityName>()
    .await
}

/// A table exported row by row.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Table {
    Journal,
    Events,
    Markers,
    ConfigRecords,
    StateRecords,
}

#[derive(Debug, Deserialize)]
pub struct ExportRequest {
    pub table: Table,
    /// Range start, Unix ms (inclusive).
    pub from: i64,
    /// Range end, Unix ms (exclusive).
    pub to: i64,
    pub format: Format,
    /// IANA time zone of the `time` column, e.g. `Europe/Berlin`. Defaults to UTC.
    #[serde(default)]
    pub timezone: Option<String>,
}

pub async fn export(
    State(state): State<LegacyApiState>,
    Json(body): Json<ExportRequest>,
) -> AxumResponse {
    if let Err(message) = check_range(body.from, body.to) {
        return ResponseUtil::error(message);
    }
    let query = table_export_query(
        &state.db,
        body.table,
        timezone(&body.timezone),
        body.from,
        body.to,
    );
    stream_response(query, body.format).await
}

/// The rows of `table` in `[from, to)`, oldest first, with readable columns.
fn table_export_query(
    db: &clickhouse::Client,
    table: Table,
    timezone: &str,
    from: i64,
    to: i64,
) -> Query {
    db.query(&table_sql(table))
        .bind(timezone)
        .bind(from)
        .bind(to)
}

/// Vendor, machine and serial of the `identity` column (see `MachineInstanceIdentification`).
const MACHINE_COLUMNS_SQL: &str = "bitShiftRight(identity, 48) AS vendor,
    bitAnd(bitShiftRight(identity, 32), 65535) AS machine,
    bitAnd(identity, 4294967295) AS serial";

/// SQL of [`table_export_query`]. Placeholders: time zone, from, to.
fn table_sql(table: Table) -> String {
    let (columns, from) = match table {
        Table::Journal => (
            "transform(priority, [0, 1, 2, 3, 4, 5, 6, 7],
                ['emergency', 'alert', 'critical', 'error', 'warning', 'notice', 'info', 'debug'],
                '') AS level,
             identifier, unit, pid, message, boot_id"
                .to_string(),
            "system_journal",
        ),
        Table::Events => (
            format!("{MACHINE_COLUMNS_SQL}, name, toJSONString(data) AS data"),
            "machine_events",
        ),
        Table::Markers => (
            format!("{MACHINE_COLUMNS_SQL}, name, color"),
            "machine_markers",
        ),
        Table::ConfigRecords => (
            format!(
                "{MACHINE_COLUMNS_SQL}, name, toString(event_type) AS event,
                 toJSONString(event_data) AS data"
            ),
            "machine_config_property_records",
        ),
        Table::StateRecords => (
            format!(
                "{MACHINE_COLUMNS_SQL}, name, toString(event_type) AS event,
                 toJSONString(event_data) AS data"
            ),
            "machine_state_property_records",
        ),
    };
    format!(
        "SELECT toTimeZone(timestamp, ?) AS time, {columns}
         FROM {from}
         WHERE timestamp >= fromUnixTimestamp64Milli(?)
           AND timestamp <  fromUnixTimestamp64Milli(?)
         ORDER BY timestamp"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Against a real ClickHouse, e.g. `docker run -p 18123:8123 clickhouse/clickhouse-server`;
    /// see `crate::test_db`.
    #[tokio::test]
    #[ignore]
    async fn contents_and_table_export_run_on_clickhouse() {
        let db = crate::test_db().await;
        let identity = MachineInstanceIdentification::from_u64((1 << 48) | (4 << 32) | 7).to_u64();
        // recent times: the 30 day TTL drops older rows right away
        let t0 = chrono::Utc::now().timestamp_millis() - 600_000;
        let (from, to) = (t0 - 60_000, t0 + 600_000);
        db.query(
            "INSERT INTO machine_measurements (timestamp, identity, name, value) VALUES
                (fromUnixTimestamp64Milli(?), ?, 'heating.nozzle.temperature', 200),
                (fromUnixTimestamp64Milli(?), ?, 'screw.rpm', 30)",
        )
        .bind(t0)
        .bind(identity)
        .bind(t0 + 1_000)
        .bind(identity)
        .execute()
        .await
        .unwrap();
        db.query(
            r#"INSERT INTO machine_config_property_records
               (timestamp, identity, name, event_type, event_data) VALUES
               (fromUnixTimestamp64Milli(?), ?, 'screw.target_rpm', 'Registered',
                '{"Registered":{"default":{"float":30.0}}}'),
               (fromUnixTimestamp64Milli(?), ?, 'mode', 'Registered',
                '{"Registered":{"default":{"enum":"standby"}}}')"#,
        )
        .bind(t0 - 1_000)
        .bind(identity)
        .bind(t0 - 1_000)
        .bind(identity)
        .execute()
        .await
        .unwrap();

        let machines = read_contents(&db, from, to).await.unwrap();
        assert_eq!(machines.len(), 1);
        assert_eq!(machines[0].machine_identification_unique.serial, 7);
        assert_eq!(
            machines[0].measurements,
            ["heating.nozzle.temperature", "screw.rpm"]
        );
        assert_eq!(machines[0].targets, ["screw.target_rpm"]);

        for table in [
            Table::Journal,
            Table::Events,
            Table::Markers,
            Table::ConfigRecords,
            Table::StateRecords,
        ] {
            let mut cursor = table_export_query(&db, table, "Europe/Berlin", from, to)
                .fetch_bytes("CSVWithNames")
                .unwrap();
            let mut csv = Vec::new();
            while let Some(chunk) = cursor.next().await.unwrap() {
                csv.extend_from_slice(&chunk);
            }
            let csv = String::from_utf8(csv).unwrap();
            assert!(csv.starts_with("\"time\""), "{table:?}: {csv}");
            if matches!(table, Table::ConfigRecords) {
                assert!(csv.contains("\"screw.target_rpm\""), "{csv}");
                assert!(csv.contains("1,4,7,"), "machine columns: {csv}");
            }
        }
    }

    #[test]
    fn every_table_query_takes_timezone_from_and_to() {
        for table in [
            Table::Journal,
            Table::Events,
            Table::Markers,
            Table::ConfigRecords,
            Table::StateRecords,
        ] {
            assert_eq!(table_sql(table).matches('?').count(), 3, "{table:?}");
        }
    }
}
