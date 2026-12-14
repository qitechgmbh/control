mod api;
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

use crate::machines::ExtruderV1;
use crate::machines::ExtruderV2;
use crate::machines::LaserV1;
use crate::machines::WinderV1_7031_Spool;
use crate::machines::WinderV1_Regular;
use crate::machines::aquapath::AquapathV1;

#[tokio::main]
pub async fn main() -> anyhow::Result<()> {
    interface::bring_up_all_ethernet();
    let mut config_rt = RuntimeConfiguration::new()
        .requests_per_cycle_max(10)
        .export_interval(Duration::from_secs_f64(1.0 / 32.0))
        .machine::<AquapathV1>()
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
            tracing_subscriber::fmt()
                .with_target(false)
                .with_ansi(false)
                .init();
            log_startup_environment(stay_in_preop, &ecat_env);

            // channel so rest api can notify the socketio handler when a request is send
            // so we can send a state event for the frontend.
            let (tx, rx) = mpsc::channel(32);
            let (runtime_lost_tx, runtime_lost_rx) = watch::channel(false);

            let state = SharedState::default();
            let mut state_legacy = LegacySharedState::new();

            // --- seed the setup page's port list; the runtime does not announce it ---
            api::broadcast_modbus_devices(&mut state_legacy);

            let config_hub = HubConfiguration::new()
                .listener(SocketIODispatcher::new(
                    state.clone(),
                    state_legacy.clone(),
                    rx,
                    runtime_lost_tx,
                ))
                .actor(Server::new(
                    state,
                    state_legacy,
                    tx,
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
            sync_manager_watchdog_ms: parse_env_positive_u64(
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
        op_ramp_grace_cycles: 10000,
        max_consecutive_tx_rx_failures: ecat_env.max_consecutive_failures,
        max_consecutive_failure_duration: Some(Duration::from_millis(
            ecat_env.max_failure_duration_ms,
        )),
        pdu_timeout: Duration::from_millis(ecat_env.pdu_timeout_ms),
        op_recovery: OpRecoveryConfig {
            enabled: ecat_env.op_recovery_enabled,
            allowed_identities: None,
            ..OpRecoveryConfig::default()
        },
        default_sync_manager_watchdog: Some(Duration::from_millis(
            ecat_env.sync_manager_watchdog_ms,
        )),
    };

    EtherCATConfig {
        interface_scan_interval: Duration::from_secs(2),
        master_config,
        stay_preop,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_ethercat_timing_constants_match_robustness_spec() {
        assert_eq!(DEFAULT_ETHERCAT_PDU_TIMEOUT_MS, 25);
        assert_eq!(DEFAULT_ETHERCAT_MAX_CONSECUTIVE_FAILURES, 30_000);
        assert_eq!(DEFAULT_ETHERCAT_MAX_FAILURE_DURATION_MS, 30_000);
        assert_eq!(DEFAULT_ETHERCAT_SYNC_MANAGER_WATCHDOG_MS, 400);
    }

    #[test]
    fn parse_env_helpers_handle_valid_and_invalid_inputs() {
        assert_eq!(parse_env_u64("TEST", Some("42"), 8), 42);
        assert_eq!(parse_env_u64("TEST", Some(" 0 "), 8), 0);
        assert_eq!(parse_env_u64("TEST", None, 8), 8);
        assert_eq!(parse_env_u64("TEST", Some("-3"), 8), 8);
        assert_eq!(parse_env_u64("TEST", Some("abc"), 8), 8);

        assert_eq!(parse_env_positive_u64("TEST", Some("25"), 10), 25);
        assert_eq!(parse_env_positive_u64("TEST", Some("0"), 10), 10);
        assert_eq!(parse_env_positive_u64("TEST", Some("-5"), 10), 10);

        assert!(parse_env_bool("TEST", None, true));
        assert!(!parse_env_bool("TEST", None, false));
        assert!(parse_env_bool("TEST", Some("TRUE"), false));
        assert!(parse_env_bool("TEST", Some("1"), false));
        assert!(!parse_env_bool("TEST", Some("false"), true));
        assert!(!parse_env_bool("TEST", Some("0"), true));
        assert!(parse_env_bool("TEST", Some("invalid"), true));
    }
}
