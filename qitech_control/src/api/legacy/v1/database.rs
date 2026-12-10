//! `GET /api/v1/database/storage`: how much disk the ClickHouse database uses.
//!
//! Everything comes from ClickHouse's part metadata (`system.parts`, `system.disks`),
//! never from scanning the tables, so it answers instantly even with billions of rows.

use axum::extract::State;
use axum::response::Response as AxumResponse;
use serde::Deserialize;
use serde::Serialize;

use crate::api::legacy::LegacyApiState;
use crate::api::legacy::response_util::ResponseUtil;

const DATABASE: &str = "control_hub";

#[derive(Debug, Serialize, Deserialize, clickhouse::Row)]
pub struct TableStorage {
    pub table: String,
    pub rows: u64,
    pub bytes_on_disk: u64,
    pub compressed_bytes: u64,
    pub uncompressed_bytes: u64,
    pub parts: u64,
}

/// One daily partition of `machine_measurements`.
#[derive(Debug, Serialize, Deserialize, clickhouse::Row)]
pub struct DayStorage {
    /// `YYYYMMDD`
    pub day: String,
    pub rows: u64,
    pub bytes_on_disk: u64,
}

#[derive(Debug, Serialize, Deserialize, clickhouse::Row)]
pub struct DatabaseStorage {
    pub database: String,
    pub bytes_on_disk: u64,
}

#[derive(Debug, Serialize, Deserialize, clickhouse::Row)]
pub struct DiskStorage {
    pub name: String,
    pub path: String,
    pub free_space: u64,
    pub total_space: u64,
}

#[derive(Debug, Serialize)]
pub struct Response {
    /// `control_hub` tables, largest first.
    pub tables: Vec<TableStorage>,
    /// Measurements per day, oldest first.
    pub days: Vec<DayStorage>,
    /// Every database on the server, incl. ClickHouse's own `system` logs.
    pub databases: Vec<DatabaseStorage>,
    pub disks: Vec<DiskStorage>,
    /// Deletes still rewriting parts; their space is not free yet.
    pub pending_mutations: u64,
    /// How many measurement parts already carry the pre-aggregated graph data
    /// (projections). Parts written before an update are filled in the background; until
    /// then long graph ranges read the raw rows and are slower.
    pub projections: ProjectionStatus,
}

#[derive(Debug, Deserialize, clickhouse::Row)]
struct Count {
    n: u64,
}

#[derive(Debug, Serialize, Deserialize, clickhouse::Row)]
pub struct ProjectionStatus {
    pub parts_total: u64,
    pub parts_ready: u64,
}

pub async fn storage(State(state): State<LegacyApiState>) -> AxumResponse {
    match read_storage(&state.db).await {
        Ok(response) => ResponseUtil::ok(response),
        Err(e) => {
            tracing::error!(error = %e, "storage query failed");
            ResponseUtil::error(&format!("storage query failed: {e}"))
        }
    }
}

async fn read_storage(db: &clickhouse::Client) -> Result<Response, clickhouse::error::Error> {
    Ok(Response {
        tables: query_table_storage(db).await?,
        days: query_day_storage(db).await?,
        databases: query_database_storage(db).await?,
        disks: query_disk_storage(db).await?,
        pending_mutations: query_pending_delete_mutations(db).await?,
        projections: query_projection_status(db).await?,
    })
}

/// `control_hub` tables, largest first.
async fn query_table_storage(
    db: &clickhouse::Client,
) -> Result<Vec<TableStorage>, clickhouse::error::Error> {
    db.query(
        "SELECT table,
                sum(rows)                    AS rows,
                sum(bytes_on_disk)           AS bytes_on_disk,
                sum(data_compressed_bytes)   AS compressed_bytes,
                sum(data_uncompressed_bytes) AS uncompressed_bytes,
                count()                      AS parts
         FROM system.parts
         WHERE active AND database = ?
         GROUP BY table
         ORDER BY bytes_on_disk DESC",
    )
    .bind(DATABASE)
    .fetch_all::<TableStorage>()
    .await
}

/// Daily partitions of `machine_measurements`, oldest first.
async fn query_day_storage(
    db: &clickhouse::Client,
) -> Result<Vec<DayStorage>, clickhouse::error::Error> {
    db.query(
        "SELECT partition AS day,
                sum(rows)          AS rows,
                sum(bytes_on_disk) AS bytes_on_disk
         FROM system.parts
         WHERE active AND database = ? AND table = 'machine_measurements'
         GROUP BY partition
         ORDER BY partition",
    )
    .bind(DATABASE)
    .fetch_all::<DayStorage>()
    .await
}

/// Every database on the server, largest first.
async fn query_database_storage(
    db: &clickhouse::Client,
) -> Result<Vec<DatabaseStorage>, clickhouse::error::Error> {
    db.query(
        "SELECT database, sum(bytes_on_disk) AS bytes_on_disk
         FROM system.parts
         WHERE active
         GROUP BY database
         ORDER BY bytes_on_disk DESC",
    )
    .fetch_all::<DatabaseStorage>()
    .await
}

async fn query_disk_storage(
    db: &clickhouse::Client,
) -> Result<Vec<DiskStorage>, clickhouse::error::Error> {
    db.query("SELECT name, path, free_space, total_space FROM system.disks ORDER BY name")
        .fetch_all::<DiskStorage>()
        .await
}

/// Deletes in `control_hub` that are still rewriting parts.
async fn query_pending_delete_mutations(
    db: &clickhouse::Client,
) -> Result<u64, clickhouse::error::Error> {
    let count = db
        .query(
            "SELECT count() AS n FROM system.mutations
             WHERE database = ? AND NOT is_done AND command ILIKE '%DELETE%'",
        )
        .bind(DATABASE)
        .fetch_one::<Count>()
        .await?;
    Ok(count.n)
}

/// How many active measurement parts already carry both aggregate projections.
async fn query_projection_status(
    db: &clickhouse::Client,
) -> Result<ProjectionStatus, clickhouse::error::Error> {
    db.query(
        "SELECT count() AS parts_total,
                countIf(has(projections, 'p_5s') AND has(projections, 'p_1m')) AS parts_ready
         FROM system.parts
         WHERE active AND database = ? AND table = 'machine_measurements'",
    )
    .bind(DATABASE)
    .fetch_one::<ProjectionStatus>()
    .await
}
