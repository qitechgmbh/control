mod api;
mod logging;
mod machines;
mod modbus;
mod transmission;
mod types;

use std::env;
use std::time::Duration;

use api::LegacySharedState;
use api::Server;
use api::SharedState;
use api::SocketIODispatcher;
use qitech_control_core::interface;
use qitech_framework::HubConfiguration;
use qitech_framework::machine::LaserDevice;
use qitech_framework::machine::MachineDescriptor;
use qitech_framework::run_debug;
use qitech_framework::run_with_hub;
use qitech_framework::run_with_tui;
use qitech_framework::runtime::EtherCATConfig;
use qitech_framework::runtime::RuntimeConfiguration;
use qitech_lib::ethercat_hal::DcConfiguration;
use qitech_lib::ethercat_hal::MasterConfiguration;
use qitech_lib::ethercat_hal::RtOptimizationConfig;
use tokio::sync::mpsc;

use crate::api::ClickhouseWriter;
use crate::machines::ExtruderV1;
use crate::machines::ExtruderV2;
use crate::machines::LaserV1;
use crate::machines::WinderV1_7031_Spool;
use crate::machines::WinderV1_Regular;
use crate::machines::aquapath::AquapathDualHeated;
use crate::machines::aquapath::AquapathSingleHeated;

#[tokio::main]
pub async fn main() -> anyhow::Result<()> {
    interface::bring_up_all_ethernet();
    let mut config_rt = RuntimeConfiguration::new()
        .requests_per_cycle_max(10)
        .export_interval(Duration::from_secs_f64(1.0 / 32.0))
        .machine::<AquapathDualHeated>()
        .machine::<AquapathSingleHeated>()
        .machine::<WinderV1_Regular>()
        .machine::<WinderV1_7031_Spool>()
        .machine::<ExtruderV1>()
        .machine::<ExtruderV2>()
        .machine::<LaserV1>();

    // --- bind the modbus rtu drivers to whichever ports the user assigned them to ---
    for assignment in modbus::assignments::read() {
        config_rt = if assignment.machine.machine == LaserV1::IDENTIFICATION {
            config_rt.modbus_rtu_device::<LaserDevice>(
                assignment.port,
                assignment.machine,
                assignment.slave_id,
                None,
            )
        } else {
            tracing::warn!(
                "no modbus rtu driver for machine {} assigned to port {}",
                assignment.machine,
                assignment.port
            );

            config_rt
        };
    }

    // --- determine if ethercat is enabled ---
    let stay_in_preop = std::env::var("QITECH_MODE").unwrap_or_default() == "preop"
        || std::env::args().any(|a| a == "preop");

    let config_rt = match env::var("ETHERCAT_ENABLED").as_deref() {
        Ok("false") => config_rt,
        _ => config_rt.ethercat(ecat_config(stay_in_preop)),
    };
    match env::var("CONTROL_MODE").as_deref() {
        Ok("DEBUG") => {
            run_debug(config_rt);
            Ok(())
        }
        Ok("TUI") => run_with_tui(config_rt, Default::default()).await,

        // HUB config
        _ => {
            logging::init();

            // channel so rest api can notify the socketio handler when a request is send
            // so we can send a state event for the frontend.
            let (tx, rx) = mpsc::channel(32);

            let state = SharedState::default();
            let mut state_legacy = LegacySharedState::new();

            // --- seed the setup page's port list; the runtime does not announce it ---
            api::broadcast_modbus_devices(&mut state_legacy);

            // --- select database ---
            let client = init_db().await;

            let config_hub = HubConfiguration::new()
                .listener(SocketIODispatcher::new(
                    state.clone(),
                    state_legacy.clone(),
                    rx,
                ))
                .listener(ClickhouseWriter::new(client.clone()).await)
                .actor(Server::new(state, state_legacy, tx, client));
            run_with_hub(config_rt, config_hub).await
        }
    }
}

fn ecat_config(stay_preop: bool) -> EtherCATConfig {
    let target_cycle_time_us: u64 = 1000;

    let dc_config = DcConfiguration {
        start_delay: Duration::from_millis(100),
        sync0_period: Duration::from_micros(target_cycle_time_us),
        sync0_shift: Duration::from_micros(target_cycle_time_us / 2),
        target_dc_tick: 500,
    };

    let opt_config = RtOptimizationConfig {
        ethercat_loop_thread_core: 3,
        ethercat_loop_thread_priority: 99,
        ethercat_io_thread_core: 3,
        ethercat_io_thread_priority: 50,
        pin_irq_core: Some(3),
        lock_memory: cfg!(target_os = "linux"),
    };

    let master_config = MasterConfiguration {
        target_cycle_time_us: target_cycle_time_us as usize,
        tx_rx_config: qitech_lib::ethercat_hal::MasterTxRxConfig::TxRxIoUring,
        realtime_optimizations: None,
        dc_config,
        wkc_mismatch_threshold: 5,
        op_ramp_grace_cycles: 10000,
        max_consecutive_tx_rx_failures: 5,
    };

    EtherCATConfig {
        interface_scan_interval: Duration::from_secs(2),
        master_config,
        stay_preop,
    }
}

/// Returns the `control_hub` client at once and runs the migrations in the background,
/// retrying until ClickHouse answers. The machines must not wait for the database: inserts
/// made before the migrations have run fail and are logged by the writer.
async fn init_db() -> clickhouse::Client {
    let client = clickhouse::Client::default()
        .with_url("http://127.0.0.1:8123")
        .with_user("default")
        .with_setting("allow_experimental_json_type", "1")
        .with_setting("input_format_binary_read_json_as_string", "1");

    let migrate_client = client.clone();
    tokio::spawn(async move {
        let mut attempt: u32 = 0;
        loop {
            match migrate_db(&migrate_client).await {
                Ok(()) => {
                    tracing::info!("database migrations done");
                    api::journal::spawn(migrate_client.with_database("control_hub"));
                    break;
                }
                Err(e) => {
                    attempt += 1;
                    if attempt == 1 || attempt % 12 == 0 {
                        tracing::warn!(attempt, "database migrations failed, retrying: {e:#}");
                    }
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
            }
        }
    });

    // --- select database ---
    client.with_database("control_hub")
}

/// A freshly migrated, empty `control_hub` on the ClickHouse at `CLICKHOUSE_URL`, for the
/// `#[ignore]`d database tests. They share it, so run them one at a time:
/// `CLICKHOUSE_URL=http://localhost:18123 cargo test -p qitech_control -- --ignored --test-threads=1`
#[cfg(test)]
async fn test_db() -> clickhouse::Client {
    let url = env::var("CLICKHOUSE_URL").expect("CLICKHOUSE_URL is set");
    let client = clickhouse::Client::default()
        .with_url(url)
        .with_setting("allow_experimental_json_type", "1")
        .with_setting("input_format_binary_read_json_as_string", "1");
    client
        .query("DROP DATABASE IF EXISTS control_hub SYNC")
        .execute()
        .await
        .expect("ClickHouse answers");
    migrate_db(&client).await.expect("migrations run");
    client.with_database("control_hub")
}

async fn migrate_db(client: &clickhouse::Client) -> anyhow::Result<()> {
    // --- create database ---
    client
        .query("CREATE DATABASE IF NOT EXISTS control_hub")
        .execute()
        .await?;

    // --- create migration ---
    let migration = include_str!("../migrations/init_machine_config_property_records.sql");
    client.query(migration).execute().await?;

    let migration = include_str!("../migrations/init_machine_state_property_records.sql");
    client.query(migration).execute().await?;
    upgrade_machine_state_property_records(client).await?;

    let migration = include_str!("../migrations/init_machine_measurements.sql");
    client.query(migration).execute().await?;
    upgrade_machine_measurements(client).await?;
    upgrade_machine_measurements_projections(client).await?;

    let migration = include_str!("../migrations/init_machine_events.sql");
    client.query(migration).execute().await?;

    let migration = include_str!("../migrations/init_machine_markers.sql");
    client.query(migration).execute().await?;

    let migration = include_str!("../migrations/init_system_journal.sql");
    client.query(migration).execute().await?;

    Ok(())
}

/// Adds the 30 day expiry to a `machine_state_property_records` table created without it.
/// ClickHouse then also expires the rows already stored, in the background.
async fn upgrade_machine_state_property_records(client: &clickhouse::Client) -> anyhow::Result<()> {
    let create: String = client
        .query(
            "SELECT create_table_query FROM system.tables
             WHERE database = 'control_hub' AND name = 'machine_state_property_records'",
        )
        .fetch_one()
        .await?;
    if create.contains(" TTL ") {
        return Ok(());
    }

    tracing::info!("adding the 30 day expiry to machine_state_property_records");
    client
        .query(
            "ALTER TABLE control_hub.machine_state_property_records
             MODIFY TTL timestamp + INTERVAL 30 DAY",
        )
        .execute()
        .await?;
    Ok(())
}

/// Upgrades a `machine_measurements` table from before the codecs (with the `by_time`
/// projection) in place. Skipped once the table has the new definition, so it does not
/// queue a mutation on every start.
async fn upgrade_machine_measurements(client: &clickhouse::Client) -> anyhow::Result<()> {
    let create: String = client
        .query(
            "SELECT create_table_query FROM system.tables
             WHERE database = 'control_hub' AND name = 'machine_measurements'",
        )
        .fetch_one()
        .await?;
    if !create.contains("by_time") && create.contains("DoubleDelta") {
        return Ok(());
    }

    tracing::info!("upgrading machine_measurements storage (drop projection, add codecs)");
    let upgrade = include_str!("../migrations/upgrade_machine_measurements_storage.sql");
    for statement in sql_statements(upgrade) {
        client.query(&statement).execute().await?;
    }
    Ok(())
}

/// Adds the history projections (see `init_machine_measurements.sql`) to a table created
/// before them, and fills them for parts written before they existed. The fill is a
/// background mutation; it is started again on the next start if it was interrupted.
async fn upgrade_machine_measurements_projections(
    client: &clickhouse::Client,
) -> anyhow::Result<()> {
    let create: String = client
        .query(
            "SELECT create_table_query FROM system.tables
             WHERE database = 'control_hub' AND name = 'machine_measurements'",
        )
        .fetch_one()
        .await?;
    if !create.contains("p_5s") || !create.contains("p_1m") {
        tracing::info!("adding the history projections to machine_measurements");
        let upgrade = include_str!("../migrations/upgrade_machine_measurements_projections.sql");
        for statement in sql_statements(upgrade) {
            client.query(&statement).execute().await?;
        }
    }

    let parts_missing: u64 = client
        .query(
            "SELECT count() FROM system.parts
             WHERE active AND database = 'control_hub' AND table = 'machine_measurements'
               AND NOT (has(projections, 'p_5s') AND has(projections, 'p_1m'))",
        )
        .fetch_one()
        .await?;
    let fill_running: u64 = client
        .query(
            "SELECT count() FROM system.mutations
             WHERE database = 'control_hub' AND table = 'machine_measurements'
               AND NOT is_done AND command ILIKE '%MATERIALIZE PROJECTION%'",
        )
        .fetch_one()
        .await?;
    if parts_missing > 0 && fill_running == 0 {
        tracing::info!(
            parts_missing,
            "filling the history projections in the background"
        );
        for projection in ["p_1m", "p_5s"] {
            client
                .query(&format!(
                    "ALTER TABLE control_hub.machine_measurements MATERIALIZE PROJECTION {projection}"
                ))
                .execute()
                .await?;
        }
    }
    Ok(())
}

/// The statements of a migration file: `--` comment lines removed (they may contain
/// `;`), then split at `;`.
fn sql_statements(sql: &str) -> Vec<String> {
    let code = sql
        .lines()
        .filter(|line| !line.trim_start().starts_with("--"))
        .collect::<Vec<_>>()
        .join("\n");
    code.split(';')
        .map(str::trim)
        .filter(|statement| !statement.is_empty())
        .map(str::to_owned)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::sql_statements;

    #[test]
    fn projection_migration_splits_into_its_alter_statements() {
        let sql = include_str!("../migrations/upgrade_machine_measurements_projections.sql");
        let statements = sql_statements(sql);
        assert_eq!(statements.len(), 2);
        assert!(
            statements
                .iter()
                .all(|s| s.contains("ADD PROJECTION IF NOT EXISTS"))
        );
    }

    #[test]
    fn upgrade_migration_splits_into_its_alter_statements() {
        let sql = include_str!("../migrations/upgrade_machine_measurements_storage.sql");
        let statements = sql_statements(sql);
        assert_eq!(statements.len(), 3);
        assert!(
            statements
                .iter()
                .all(|s| s.trim_start().starts_with("ALTER TABLE"))
        );
    }
}

#[cfg(test)]
mod migration_tests {
    use super::*;

    /// Against a real ClickHouse, see `test_db`.
    #[tokio::test]
    #[ignore]
    async fn adds_the_expiry_to_an_existing_state_table() {
        let db = test_db().await;
        let table = "control_hub.machine_state_property_records";
        for statement in [
            format!("ALTER TABLE {table} REMOVE TTL"),
            format!(
                "INSERT INTO {table} SELECT now() - INTERVAL days DAY, 1, 'x', 'Registered', '{{}}'
                 FROM (SELECT arrayJoin([1, 40]) AS days)"
            ),
        ] {
            db.query(&statement).execute().await.unwrap();
        }

        migrate_db(&db).await.unwrap();
        migrate_db(&db).await.unwrap();

        let mut rows = 0u64;
        for _ in 0..50 {
            rows = db
                .query(&format!("SELECT count() FROM {table}"))
                .fetch_one()
                .await
                .unwrap();
            if rows == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert_eq!(
            rows, 1,
            "the 40 day old row is gone, the recent one is kept"
        );
    }
}
