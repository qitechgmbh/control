//! `POST /api/v1/machine/history`: downsampled measurement history and step-wise
//! config (target) history from ClickHouse for the graph pages.
//!
//! Measurements are reduced inside ClickHouse to one point per time bucket: the mean
//! (drawn as the line) plus the min and max (drawn as a faint band, so a spike is never
//! lost). The response stays at one point per bucket no matter how many raw rows the
//! range holds. Buckets are
//! aligned to the Unix epoch, so the UI can fetch only the newest buckets of a live
//! view and splice them onto what it already has.

use std::collections::HashMap;

use axum::Json;
use axum::extract::State;
use axum::response::Response as AxumResponse;
use qitech_framework::MachineInstanceIdentification;
use serde::Deserialize;
use serde::Serialize;

use crate::api::legacy::LegacyApiState;
use crate::api::legacy::response_util::ResponseUtil;
use crate::api::legacy::types::LegacyMachineIdentificationUnique;

/// Upper bound on buckets per series, whatever the client asks for.
const MAX_BUCKETS: i64 = 20_000;
/// Upper bound on names per request (a whole-machine export sends every path).
pub(super) const MAX_NAMES: usize = 256;

#[derive(Debug, Deserialize)]
pub struct Request {
    pub machine_identification_unique: LegacyMachineIdentificationUnique,
    /// Measurement paths, e.g. `heating.nozzle.temperature`.
    #[serde(default)]
    pub measurements: Vec<String>,
    /// Config property paths whose accepted values form a step series, e.g. `screw.target_rpm`.
    #[serde(default)]
    pub targets: Vec<String>,
    /// Range start, Unix ms (inclusive).
    pub from: i64,
    /// Range end, Unix ms (exclusive).
    pub to: i64,
    /// Requested bucket width in ms. Raised server-side if the range would exceed `MAX_BUCKETS`.
    pub bucket_ms: i64,
}

/// Columnar series: `t[i]` (Unix ms) belongs to `v[i]`.
#[derive(Debug, Default, Serialize)]
pub struct Series {
    pub t: Vec<i64>,
    pub v: Vec<f64>,
}

/// One point per bucket: `t[i]` is the mean sample time (Unix ms), `v[i]` the mean,
/// `min[i]`/`max[i]` the extremes and `n[i]` the number of samples of the bucket.
#[derive(Debug, Default, Serialize)]
pub struct BucketSeries {
    pub t: Vec<i64>,
    pub v: Vec<f64>,
    pub min: Vec<f64>,
    pub max: Vec<f64>,
    pub n: Vec<u64>,
}

#[derive(Debug, Serialize)]
pub struct Response {
    /// Bucket width actually used.
    pub bucket_ms: i64,
    pub measurements: HashMap<String, BucketSeries>,
    pub targets: HashMap<String, Series>,
}

#[derive(Debug, Deserialize, clickhouse::Row)]
struct BucketRow {
    /// 1-based index into the requested measurement names.
    idx: u64,
    t: i64,
    v_avg: f64,
    v_min: f64,
    v_max: f64,
    n: u64,
}

/// One point of a target step series.
#[derive(Debug, Deserialize, clickhouse::Row)]
struct TargetRow {
    name: String,
    t: i64,
    v: f64,
}

pub async fn post(State(state): State<LegacyApiState>, Json(body): Json<Request>) -> AxumResponse {
    if body.to <= body.from {
        return ResponseUtil::error("`to` must be greater than `from`");
    }
    if body.measurements.len() + body.targets.len() > MAX_NAMES {
        return ResponseUtil::error("too many names requested");
    }

    let identity = MachineInstanceIdentification::from(body.machine_identification_unique).to_u64();
    let span = body.to - body.from;
    let bucket_ms = cap_bucket(body.bucket_ms, span);

    let result = tokio::try_join!(
        fetch_measurements(
            &state.db,
            identity,
            &body.measurements,
            body.from,
            body.to,
            bucket_ms
        ),
        fetch_targets(&state.db, identity, &body.targets, body.from, body.to),
    );

    match result {
        Ok((measurements, targets)) => ResponseUtil::ok(Response {
            bucket_ms,
            measurements,
            targets,
        }),
        Err(e) => {
            tracing::error!(error = %e, "history query failed");
            ResponseUtil::error(&format!("history query failed: {e}"))
        }
    }
}

/// Slot widths (ms) of the aggregate projections of `machine_measurements`, coarsest first
/// (see `init_machine_measurements.sql`).
const PROJECTION_SLOTS_MS: [i64; 2] = [60_000, 5_000];

/// The requested bucket width, raised if `span` would need more than `MAX_BUCKETS`. A
/// raised width is rounded up to whole projection slots so it can still use them.
fn cap_bucket(requested_ms: i64, span: i64) -> i64 {
    let min_ms = (span + MAX_BUCKETS - 1) / MAX_BUCKETS;
    if requested_ms >= min_ms {
        return requested_ms.max(1);
    }
    // From 1 s up, a few percent wider buckets cost nothing next to reading raw rows.
    let slot = match min_ms {
        60_000.. => 60_000,
        1_000.. => 5_000,
        _ => return min_ms.max(1),
    };
    (min_ms + slot - 1) / slot * slot
}

/// Slot of the coarsest projection that tiles `bucket_ms` exactly, so every bucket is a
/// whole number of slots; `None` reads the raw rows.
fn projection_slot(bucket_ms: i64) -> Option<i64> {
    PROJECTION_SLOTS_MS
        .into_iter()
        .find(|slot| bucket_ms >= *slot && bucket_ms % slot == 0)
}

/// SQL of [`query_buckets_projection`]. Every expression must be spelled exactly as in the
/// projection definition, otherwise ClickHouse silently falls back to the raw rows
/// (`projection_query_matches_migration` guards this).
fn projection_sql(slot_ms: i64) -> String {
    let slot = format!("intDiv(toUnixTimestamp64Milli(timestamp), {slot_ms})");
    let ok = "ifNull(isFinite(value), 0)";
    format!(
        "SELECT
            indexOf(?, name)                                                AS idx,
            countIf({ok})                                                   AS n,
            toInt64(sumIf(toUnixTimestamp64Milli(timestamp), {ok}) / n)     AS t,
            sumIf(assumeNotNull(value), {ok}) / n                           AS v_avg,
            minIf(assumeNotNull(value), {ok})                               AS v_min,
            maxIf(assumeNotNull(value), {ok})                               AS v_max
        FROM machine_measurements
        WHERE identity = ?
          AND name IN ?
          AND {slot} >= ?
          AND {slot} < ?
        GROUP BY idx, intDiv({slot}, ?) AS bucket
        HAVING n > 0
        ORDER BY idx, bucket"
    )
}

async fn fetch_measurements(
    db: &clickhouse::Client,
    identity: u64,
    names: &[String],
    from: i64,
    to: i64,
    bucket_ms: i64,
) -> Result<HashMap<String, BucketSeries>, clickhouse::error::Error> {
    if names.is_empty() {
        return Ok(HashMap::new());
    }

    let rows = match projection_slot(bucket_ms) {
        Some(slot_ms) => {
            query_buckets_projection(db, identity, names, from, to, bucket_ms, slot_ms).await?
        }
        None => query_buckets_raw(db, identity, names, from, to, bucket_ms).await?,
    };

    let mut out: HashMap<String, BucketSeries> = names
        .iter()
        .map(|name| (name.clone(), BucketSeries::default()))
        .collect();

    for row in rows {
        let Some(name) = names.get((row.idx as usize).wrapping_sub(1)) else {
            continue;
        };
        let series = out.get_mut(name).expect("initialised above");
        series.t.push(row.t);
        series.v.push(row.v_avg);
        series.min.push(row.v_min);
        series.max.push(row.v_max);
        series.n.push(row.n);
    }

    Ok(out)
}

/// Step series of accepted values per config property. The first point is the value in
/// effect at `from` (if any record precedes the range), placed at `from`.
pub(super) async fn fetch_targets(
    db: &clickhouse::Client,
    identity: u64,
    targets: &[String],
    from: i64,
    to: i64,
) -> Result<HashMap<String, Series>, clickhouse::error::Error> {
    if targets.is_empty() {
        return Ok(HashMap::new());
    }

    let mut out: HashMap<String, Series> = targets
        .iter()
        .map(|name| (name.clone(), Series::default()))
        .collect();

    for row in query_target_steps(db, identity, targets, from, to).await? {
        if let Some(series) = out.get_mut(&row.name) {
            series.t.push(row.t);
            series.v.push(row.v);
        }
    }

    Ok(out)
}

/// Mean, min and max per `bucket_ms` bucket from the pre-aggregated `slot_ms` projection.
/// A 30 day range reads ~43k rows per series instead of ~83M. The range is widened to
/// whole slots, at most one slot on each side.
async fn query_buckets_projection(
    db: &clickhouse::Client,
    identity: u64,
    names: &[String],
    from: i64,
    to: i64,
    bucket_ms: i64,
    slot_ms: i64,
) -> Result<Vec<BucketRow>, clickhouse::error::Error> {
    db.query(&projection_sql(slot_ms))
        .bind(names)
        .bind(identity)
        .bind(names)
        .bind(from.div_euclid(slot_ms))
        .bind((to + slot_ms - 1).div_euclid(slot_ms))
        .bind(bucket_ms / slot_ms)
        .fetch_all::<BucketRow>()
        .await
}

/// Mean, min and max per `bucket_ms` bucket from the raw rows. Reads only the
/// (identity, name, timestamp) primary-key range, one pass, parallel GROUP BY.
async fn query_buckets_raw(
    db: &clickhouse::Client,
    identity: u64,
    names: &[String],
    from: i64,
    to: i64,
    bucket_ms: i64,
) -> Result<Vec<BucketRow>, clickhouse::error::Error> {
    db.query(
        "SELECT
            indexOf(?, name)                                    AS idx,
            toInt64(avg(toUnixTimestamp64Milli(timestamp)))     AS t,
            avg(v)                                              AS v_avg,
            min(v)                                              AS v_min,
            max(v)                                              AS v_max,
            count()                                             AS n
        FROM
        (
            SELECT timestamp, name, assumeNotNull(value) AS v
            FROM machine_measurements
            WHERE identity = ?
              AND name IN ?
              AND timestamp >= fromUnixTimestamp64Milli(?)
              AND timestamp <  fromUnixTimestamp64Milli(?)
              AND value IS NOT NULL
              AND isFinite(assumeNotNull(value))
        )
        GROUP BY idx, intDiv(toUnixTimestamp64Milli(timestamp), ?) AS bucket
        ORDER BY idx, bucket",
    )
    .bind(names)
    .bind(identity)
    .bind(names)
    .bind(from)
    .bind(to)
    .bind(bucket_ms)
    .fetch_all::<BucketRow>()
    .await
}

/// Numeric value of a `machine_config_property_records` row: the default of a `Registered`
/// or the value of a `Written`, NULL for non-numeric values. The scalar is
/// `{"float": x}`, `{"integer": x}` or `{"boolean": x}`.
pub(super) const CONFIG_VALUE_SQL: &str = "coalesce(
    event_data.Registered.default.float.:Float64,
    toFloat64(event_data.Registered.default.integer.:Int64),
    toFloat64(event_data.Registered.default.boolean.:Bool),
    event_data.Written.value.float.:Float64,
    toFloat64(event_data.Written.value.integer.:Int64),
    toFloat64(event_data.Written.value.boolean.:Bool))";

/// Rows of `machine_config_property_records` that set a value: a `Registered` (its default)
/// or a `Written` the machine accepted (`outcome.Accepted.changed` exists only then).
pub(super) const CONFIG_ACCEPTED_SQL: &str = "(event_type = 'Registered'
    OR (event_type = 'Written' AND event_data.Written.outcome.Accepted.changed IS NOT NULL))";

/// SQL of [`query_target_steps`].
///
/// `accepted` holds every accepted numeric value before `to`. The step series is the newest
/// value before `from` (placed at `from`), followed by the records in `[from, to)`, keeping
/// only those that change the value. `src` orders the value at `from` before a record at
/// exactly `from`.
fn target_steps_sql() -> String {
    format!(
        "
    WITH accepted AS (
        SELECT CAST(name, 'String') AS name, timestamp, assumeNotNull(value) AS v
        FROM (
            SELECT name, timestamp, {CONFIG_VALUE_SQL} AS value
            FROM machine_config_property_records
            WHERE identity = ?
              AND name IN ?
              AND timestamp < fromUnixTimestamp64Milli(?)
              AND {CONFIG_ACCEPTED_SQL}
        )
        WHERE value IS NOT NULL
    )
    SELECT name, t, v
    FROM (
        SELECT name, t, v,
               lagInFrame(toNullable(v)) OVER (
                   PARTITION BY name ORDER BY t, src
                   ROWS BETWEEN 1 PRECEDING AND CURRENT ROW
               ) AS prev
        FROM (
            SELECT name, toInt64(?) AS t, 0 AS src, argMax(v, timestamp) AS v
            FROM accepted
            WHERE timestamp < fromUnixTimestamp64Milli(?)
            GROUP BY name

            UNION ALL

            SELECT name, toUnixTimestamp64Milli(timestamp) AS t, 1 AS src, v
            FROM accepted
            WHERE timestamp >= fromUnixTimestamp64Milli(?)
        )
    )
    WHERE prev IS NULL OR v != prev
    ORDER BY name, t"
    )
}

/// Step series of the accepted values of `names` over `[from, to)`, ordered by name and time.
async fn query_target_steps(
    db: &clickhouse::Client,
    identity: u64,
    names: &[String],
    from: i64,
    to: i64,
) -> Result<Vec<TargetRow>, clickhouse::error::Error> {
    db.query(&target_steps_sql())
        .bind(identity)
        .bind(names)
        .bind(to)
        .bind(from)
        .bind(from)
        .bind(from)
        .fetch_all::<TargetRow>()
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_coarsest_projection_that_tiles_the_bucket() {
        assert_eq!(projection_slot(1_800_000), Some(60_000));
        assert_eq!(projection_slot(60_000), Some(60_000));
        assert_eq!(projection_slot(30_000), Some(5_000));
        assert_eq!(projection_slot(15_000), Some(5_000));
        assert_eq!(projection_slot(5_000), Some(5_000));
        assert_eq!(projection_slot(2_000), None);
        assert_eq!(projection_slot(64_801), None);
    }

    /// Output columns (the `AS` aliases before `FROM`) of a bucket query.
    fn output_columns(query: &str) -> Vec<String> {
        let select = &query[..query.find("FROM").expect("has FROM")];
        let mut columns: Vec<String> = select
            .split(" AS ")
            .skip(1)
            .map(|rest| rest.split(',').next().unwrap().trim().to_owned())
            .collect();
        columns.sort();
        columns
    }

    /// The `clickhouse` crate rejects a result whose columns differ from `BucketRow`'s
    /// fields, failing every request of that path (this broke the long graph ranges once).
    #[test]
    fn projection_query_columns_match_bucket_row() {
        let mut fields = vec!["idx", "n", "t", "v_avg", "v_max", "v_min"];
        fields.sort();
        for slot_ms in PROJECTION_SLOTS_MS {
            assert_eq!(output_columns(&projection_sql(slot_ms)), fields);
        }
    }

    #[test]
    fn raised_buckets_stay_on_projection_slots() {
        const DAY: i64 = 86_400_000;
        // requested width kept when it fits
        assert_eq!(cap_bucket(1_800_000, 30 * DAY), 1_800_000);
        // 30 days at 1 ms: raised to 129.6 s, rounded up to 3 whole minutes
        assert_eq!(cap_bucket(1, 30 * DAY), 180_000);
        assert_eq!(projection_slot(cap_bucket(1, 30 * DAY)), Some(60_000));
        // 1 day at 1 ms: 4.32 s, below a minute, rounded to 5 s slots
        assert_eq!(cap_bucket(1, DAY), 5_000);
        // short spans stay raw
        assert_eq!(cap_bucket(1, 60_000), 3);
    }

    /// The query must spell every expression like the projections, or ClickHouse quietly
    /// reads the raw rows again and the long graph ranges get slow.
    #[test]
    fn projection_query_matches_migration() {
        let init = include_str!("../../../../migrations/init_machine_measurements.sql");
        let upgrade =
            include_str!("../../../../migrations/upgrade_machine_measurements_projections.sql");
        for slot_ms in PROJECTION_SLOTS_MS {
            let query = projection_sql(slot_ms);
            let slot = format!("intDiv(toUnixTimestamp64Milli(timestamp), {slot_ms})");
            for expr in [
                slot.clone(),
                "countIf(ifNull(isFinite(value), 0))".to_owned(),
                "sumIf(assumeNotNull(value), ifNull(isFinite(value), 0))".to_owned(),
                "minIf(assumeNotNull(value), ifNull(isFinite(value), 0))".to_owned(),
                "maxIf(assumeNotNull(value), ifNull(isFinite(value), 0))".to_owned(),
                "sumIf(toUnixTimestamp64Milli(timestamp), ifNull(isFinite(value), 0))".to_owned(),
            ] {
                assert!(query.contains(&expr), "query lacks {expr}");
                assert!(init.contains(&expr), "init migration lacks {expr}");
                assert!(upgrade.contains(&expr), "upgrade migration lacks {expr}");
            }
        }
    }
}
