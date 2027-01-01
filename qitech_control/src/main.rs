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
use qitech_lib::ethercat_hal::OpRecoveryConfig;
use tokio::sync::mpsc;
use tokio::sync::watch;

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
    let ecat_env = EthercatEnvConfig::from_env();

    let config_rt = match env::var("ETHERCAT_ENABLED").as_deref() {
        Ok("false") => config_rt,
        _ => config_rt.ethercat(ecat_config(stay_in_preop, &ecat_env)),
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
            log_startup_environment(stay_in_preop, &ecat_env);

            // channel so rest api can notify the socketio handler when a request is send
            // so we can send a state event for the frontend.
            let (tx, rx) = mpsc::channel(32);
            let (runtime_lost_tx, runtime_lost_rx) = watch::channel(false);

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
                    runtime_lost_tx,
                ))
                .listener(ClickhouseWriter::new(client.clone()).await)
                .actor(Server::new(
                    state,
                    state_legacy,
                    tx,
                    client,
                    runtime_lost_rx.clone(),
                ));
            run_with_hub(config_rt, config_hub).await?;
            if *runtime_lost_rx.borrow() {
                anyhow::bail!("EtherCAT runtime disconnected; exiting for service restart");
            }
            Ok(())
        }
    }
}

const ETHERCAT_TARGET_CYCLE_TIME_US: u64 = 1000;
const DEFAULT_ETHERCAT_PDU_TIMEOUT_MS: u64 = 25;
const DEFAULT_ETHERCAT_MAX_CONSECUTIVE_FAILURES: u64 = 30_000;
const DEFAULT_ETHERCAT_MAX_FAILURE_DURATION_MS: u64 = 30_000;
const DEFAULT_ETHERCAT_SYNC_MANAGER_WATCHDOG_MS: u64 = 400;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct EthercatEnvConfig {
    pdu_timeout_ms: u64,
    max_consecutive_failures: u32,
    max_failure_duration_ms: u64,
    sync_manager_watchdog_ms: u64,
    op_recovery_enabled: bool,
}

impl EthercatEnvConfig {
    fn from_env() -> Self {
        Self {
            pdu_timeout_ms: parse_env_positive_u64(
                "ETHERCAT_PDU_TIMEOUT_MS",
                read_env_var("ETHERCAT_PDU_TIMEOUT_MS").as_deref(),
                DEFAULT_ETHERCAT_PDU_TIMEOUT_MS,
            ),
            max_consecutive_failures: parse_env_u64(
                "ETHERCAT_MAX_CONSECUTIVE_FAILURES",
                read_env_var("ETHERCAT_MAX_CONSECUTIVE_FAILURES").as_deref(),
                DEFAULT_ETHERCAT_MAX_CONSECUTIVE_FAILURES,
            )
            .min(u32::MAX as u64) as u32,
            max_failure_duration_ms: parse_env_positive_u64(
                "ETHERCAT_MAX_FAILURE_DURATION_MS",
                read_env_var("ETHERCAT_MAX_FAILURE_DURATION_MS").as_deref(),
                DEFAULT_ETHERCAT_MAX_FAILURE_DURATION_MS,
            ),
            sync_manager_watchdog_ms: parse_env_u64(
                "ETHERCAT_SYNC_MANAGER_WATCHDOG_MS",
                read_env_var("ETHERCAT_SYNC_MANAGER_WATCHDOG_MS").as_deref(),
                DEFAULT_ETHERCAT_SYNC_MANAGER_WATCHDOG_MS,
            ),
            op_recovery_enabled: parse_env_bool(
                "ETHERCAT_OP_RECOVERY_ENABLED",
                read_env_var("ETHERCAT_OP_RECOVERY_ENABLED").as_deref(),
                true,
            ),
        }
    }
}

fn read_env_var(name: &str) -> Option<String> {
    env::var(name).map(Some).unwrap_or_else(|err| {
        if matches!(err, env::VarError::NotUnicode(_)) {
            tracing::warn!(
                env = name,
                "Non-UTF-8 environment variable; falling back to default"
            );
        }
        None
    })
}

fn parse_env_u64(name: &str, raw: Option<&str>, default: u64) -> u64 {
    let Some(value) = raw else {
        return default;
    };
    value.trim().parse::<u64>().unwrap_or_else(|_| {
        tracing::warn!(
            env = name,
            value,
            default,
            "Invalid u64 environment variable; falling back to default"
        );
        default
    })
}

fn parse_env_positive_u64(name: &str, raw: Option<&str>, default: u64) -> u64 {
    let Some(value) = raw else {
        return default;
    };
    value
        .trim()
        .parse::<u64>()
        .map_err(|_| ())
        .and_then(|parsed| if parsed > 0 { Ok(parsed) } else { Err(()) })
        .unwrap_or_else(|()| {
            tracing::warn!(
                env = name,
                value,
                default,
                "Invalid positive u64 environment variable; falling back to default"
            );
            default
        })
}

fn parse_env_bool(name: &str, raw: Option<&str>, default: bool) -> bool {
    let Some(value) = raw else {
        return default;
    };
    match value.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => true,
        "0" | "false" | "no" | "off" => false,
        _ => {
            tracing::warn!(
                env = name,
                value,
                default,
                "Invalid boolean environment variable; falling back to default"
            );
            default
        }
    }
}

fn read_trimmed_file(path: &str) -> Option<String> {
    std::fs::read_to_string(path)
        .ok()
        .map(|content| content.trim().to_string())
        .filter(|content| !content.is_empty())
}

fn read_os_release_version() -> Option<String> {
    if let Some(nixos) = read_trimmed_file("/run/current-system/nixos-version") {
        return Some(nixos);
    }
    let content = std::fs::read_to_string("/etc/os-release").ok()?;
    for prefix in ["BUILD_ID=", "PRETTY_NAME="] {
        if let Some(line) = content.lines().find(|line| line.starts_with(prefix)) {
            let value = line.trim_start_matches(prefix).trim_matches('"').trim();
            if !value.is_empty() {
                return Some(value.to_string());
            }
        }
    }
    None
}

fn read_cpu_model() -> Option<String> {
    let content = std::fs::read_to_string("/proc/cpuinfo").ok()?;
    content
        .lines()
        .find(|line| line.starts_with("model name"))
        .and_then(|line| line.split_once(':'))
        .map(|(_, value)| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn log_startup_environment(stay_in_preop: bool, ecat_env: &EthercatEnvConfig) {
    let logical_cpus = std::thread::available_parallelism()
        .map(std::num::NonZeroUsize::get)
        .ok();

    tracing::info!(
        pkg_version = env!("CARGO_PKG_VERSION"),
        qitech_os = env::var("QITECH_OS").ok().as_deref(),
        git_abbrev = env::var("QITECH_OS_GIT_ABBREVIATION").ok().as_deref(),
        git_commit = env::var("QITECH_OS_GIT_COMMIT").ok().as_deref(),
        git_timestamp = env::var("QITECH_OS_GIT_TIMESTAMP").ok().as_deref(),
        nixos_version = read_os_release_version().as_deref(),
        cpu_model = read_cpu_model().as_deref(),
        logical_cpus,
        kernel_cmdline = read_trimmed_file("/proc/cmdline").as_deref(),
        stay_in_preop,
        ethercat_enabled = env::var("ETHERCAT_ENABLED").ok().as_deref(),
        ethercat_pdu_timeout_ms = ecat_env.pdu_timeout_ms,
        ethercat_max_consecutive_failures = ecat_env.max_consecutive_failures,
        ethercat_max_failure_duration_ms = ecat_env.max_failure_duration_ms,
        ethercat_sync_manager_watchdog_ms = ecat_env.sync_manager_watchdog_ms,
        ethercat_op_recovery_enabled = ecat_env.op_recovery_enabled,
        "qitech-control-server startup environment"
    );
}

fn ecat_config(stay_preop: bool, ecat_env: &EthercatEnvConfig) -> EtherCATConfig {
    let target_cycle_time_us: u64 = ETHERCAT_TARGET_CYCLE_TIME_US;

    let dc_config = DcConfiguration {
        start_delay: Duration::from_millis(200),
        sync0_period: Duration::from_micros(target_cycle_time_us),
        sync0_shift: Duration::from_micros(target_cycle_time_us / 2),
        target_dc_tick: 500,
    };

    let master_config = MasterConfiguration {
        target_cycle_time_us: target_cycle_time_us as usize,
        tx_rx_config: qitech_lib::ethercat_hal::MasterTxRxConfig::TxRxIoUring,
        realtime_optimizations: None,
        dc_config,
        wkc_mismatch_threshold: 5,
        // ~1 ms per cycle: 15 s covers ~9 s cold boots without stalling for 30 s on a stuck terminal.
        op_ramp_grace_cycles: 15000,
        max_consecutive_tx_rx_failures: ecat_env.max_consecutive_failures,
        max_consecutive_failure_duration: Some(Duration::from_millis(
            ecat_env.max_failure_duration_ms,
        )),
        pdu_timeout: Duration::from_millis(ecat_env.pdu_timeout_ms),
        op_recovery: OpRecoveryConfig {
            enabled: ecat_env.op_recovery_enabled,
            ..OpRecoveryConfig::default()
        },
        default_sync_manager_watchdog: (ecat_env.sync_manager_watchdog_ms > 0)
            .then(|| Duration::from_millis(ecat_env.sync_manager_watchdog_ms)),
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

    #[test]
    fn ethercat_env_parsers_handle_defaults_zero_whitespace_and_invalid_values() {
        assert_eq!(super::parse_env_u64("X", None, 400), 400);
        assert_eq!(super::parse_env_u64("X", Some(" 0 "), 400), 0);
        assert_eq!(super::parse_env_u64("X", Some("250"), 400), 250);
        assert_eq!(super::parse_env_u64("X", Some("bad"), 400), 400);

        assert_eq!(super::parse_env_positive_u64("X", None, 25), 25);
        assert_eq!(super::parse_env_positive_u64("X", Some(" 0 "), 25), 25);
        assert_eq!(super::parse_env_positive_u64("X", Some("40"), 25), 40);
        assert_eq!(super::parse_env_positive_u64("X", Some("-1"), 25), 25);

        assert!(super::parse_env_bool("X", None, true));
        assert!(super::parse_env_bool("X", Some(" YES "), false));
        assert!(!super::parse_env_bool("X", Some("off"), true));
        assert!(!super::parse_env_bool("X", Some("invalid"), false));
    }

    #[test]
    fn ecat_config_applies_expected_defaults_and_disables_watchdog_on_zero() {
        let defaults = super::EthercatEnvConfig {
            pdu_timeout_ms: super::DEFAULT_ETHERCAT_PDU_TIMEOUT_MS,
            max_consecutive_failures: super::DEFAULT_ETHERCAT_MAX_CONSECUTIVE_FAILURES as u32,
            max_failure_duration_ms: super::DEFAULT_ETHERCAT_MAX_FAILURE_DURATION_MS,
            sync_manager_watchdog_ms: super::DEFAULT_ETHERCAT_SYNC_MANAGER_WATCHDOG_MS,
            op_recovery_enabled: true,
        };
        let cfg = super::ecat_config(false, &defaults);
        assert_eq!(cfg.master_config.op_ramp_grace_cycles, 15_000);
        assert_eq!(
            cfg.master_config.pdu_timeout,
            std::time::Duration::from_millis(25)
        );
        assert_eq!(cfg.master_config.max_consecutive_tx_rx_failures, 30_000);
        assert_eq!(
            cfg.master_config.max_consecutive_failure_duration,
            Some(std::time::Duration::from_secs(30))
        );
        assert_eq!(
            cfg.master_config.default_sync_manager_watchdog,
            Some(std::time::Duration::from_millis(400))
        );
        assert!(cfg.master_config.op_recovery.enabled);

        let disabled_wd = super::EthercatEnvConfig {
            sync_manager_watchdog_ms: 0,
            ..defaults
        };
        assert_eq!(
            super::ecat_config(false, &disabled_wd)
                .master_config
                .default_sync_manager_watchdog,
            None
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
