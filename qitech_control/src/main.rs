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
use qitech_lib::ethercat_hal::BECKHOFF_VENDOR_ID;
use qitech_lib::ethercat_hal::DcConfiguration;
use qitech_lib::ethercat_hal::MasterConfiguration;
use qitech_lib::ethercat_hal::OpRecoveryConfig;
use tokio::sync::mpsc;
use tokio::sync::watch;

const EL7031_PRODUCT_ID: u32 = 0x1b77_3052;
const EL7041_0052_PRODUCT_ID: u32 = 0x1b81_3052;
const RECOVERABLE_STEPPER_IDENTITIES: &[(u32, u32)] = &[
    (BECKHOFF_VENDOR_ID, EL7031_PRODUCT_ID),
    (BECKHOFF_VENDOR_ID, EL7041_0052_PRODUCT_ID),
];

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
            tracing_subscriber::fmt()
                .with_target(false)
                .with_ansi(false)
                .init();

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

pub(crate) fn parse_env_u64(raw: Option<&str>, default: u64) -> u64 {
    raw.and_then(|value| value.trim().parse::<u64>().ok())
        .unwrap_or(default)
}

pub(crate) fn parse_env_positive_u64(raw: Option<&str>, default: u64) -> u64 {
    match parse_env_u64(raw, default) {
        0 => default,
        value => value,
    }
}

pub(crate) fn parse_env_bool(raw: Option<&str>, default: bool) -> bool {
    let Some(value) = raw else {
        return default;
    };
    match value.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => true,
        "0" | "false" | "no" | "off" => false,
        _ => default,
    }
}

fn env_u64(name: &str, default: u64) -> u64 {
    parse_env_u64(env::var(name).ok().as_deref(), default)
}

fn env_positive_u64(name: &str, default: u64) -> u64 {
    parse_env_positive_u64(env::var(name).ok().as_deref(), default)
}

fn env_bool(name: &str, default: bool) -> bool {
    parse_env_bool(env::var(name).ok().as_deref(), default)
}

fn ecat_config(stay_preop: bool) -> EtherCATConfig {
    let target_cycle_time_us: u64 = 1000;

    let dc_config = DcConfiguration {
        start_delay: Duration::from_millis(100),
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
        max_consecutive_tx_rx_failures: env_u64("ETHERCAT_MAX_CONSECUTIVE_FAILURES", 8)
            .min(u32::MAX as u64) as u32,
        pdu_timeout: Duration::from_millis(env_positive_u64("ETHERCAT_PDU_TIMEOUT_MS", 300)),
        op_pdu_timeout: Duration::from_millis(env_positive_u64("ETHERCAT_OP_PDU_TIMEOUT_MS", 10)),
        op_recovery: OpRecoveryConfig {
            enabled: env_bool("ETHERCAT_OP_RECOVERY_ENABLED", true),
            allowed_identities: Some(RECOVERABLE_STEPPER_IDENTITIES),
            ..OpRecoveryConfig::default()
        },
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
    use qitech_lib::ethercat_hal::WAGO_VENDOR_ID;
    use qitech_lib::ethercat_hal::op_recovery::is_identity_allowed;
    use qitech_lib::ethercat_hal_devices::IdentifiedDevice;
    use qitech_lib::ethercat_hal_devices::beckhoff_modules::el2004::EL2004;
    use qitech_lib::ethercat_hal_devices::beckhoff_modules::el6021::EL6021;
    use qitech_lib::ethercat_hal_devices::beckhoff_modules::el7031::EL7031;
    use qitech_lib::ethercat_hal_devices::beckhoff_modules::el7031_0030::EL7031_0030;
    use qitech_lib::ethercat_hal_devices::beckhoff_modules::el7041_0052::EL7041_0052;

    #[test]
    fn parse_env_helpers_handle_valid_and_invalid_inputs() {
        assert_eq!(parse_env_u64(Some("42"), 8), 42);
        assert_eq!(parse_env_u64(Some(" 0 "), 8), 0);
        assert_eq!(parse_env_u64(None, 8), 8);
        assert_eq!(parse_env_u64(Some("-3"), 8), 8);
        assert_eq!(parse_env_u64(Some("abc"), 8), 8);

        assert_eq!(parse_env_positive_u64(Some("25"), 10), 25);
        assert_eq!(parse_env_positive_u64(Some("0"), 10), 10);
        assert_eq!(parse_env_positive_u64(Some("-5"), 10), 10);

        assert!(parse_env_bool(None, true));
        assert!(!parse_env_bool(None, false));
        assert!(parse_env_bool(Some("TRUE"), false));
        assert!(parse_env_bool(Some("1"), false));
        assert!(!parse_env_bool(Some("false"), true));
        assert!(!parse_env_bool(Some("0"), true));
        assert!(parse_env_bool(Some("invalid"), true));
    }

    #[test]
    fn ecat_config_defaults_stay_under_100ms_sm_watchdog() {
        let cfg = ecat_config(false);
        let master = cfg.master_config;

        assert_eq!(master.pdu_timeout, Duration::from_millis(300));
        assert_eq!(master.op_pdu_timeout, Duration::from_millis(10));
        assert_eq!(master.max_consecutive_tx_rx_failures, 8);
        assert!(
            master.op_pdu_timeout * master.max_consecutive_tx_rx_failures
                < Duration::from_millis(100)
        );
        assert!(master.op_recovery.enabled);
        assert!(master.realtime_optimizations.is_none());
    }

    #[test]
    fn op_recovery_identity_allowlist_restricts_to_el70xx_steppers() {
        let cfg = ecat_config(false).master_config.op_recovery;

        let el7031 = EL7031::identity();
        let el7031_0030 = EL7031_0030::identity();
        let el7041 = EL7041_0052::identity();
        let el2004 = EL2004::identity();
        let el6021 = EL6021::identity();

        assert!(is_identity_allowed(&cfg, el7031.vendor, el7031.product));
        assert!(is_identity_allowed(
            &cfg,
            el7031_0030.vendor,
            el7031_0030.product
        ));
        assert!(is_identity_allowed(&cfg, el7041.vendor, el7041.product));

        assert!(!is_identity_allowed(&cfg, el2004.vendor, el2004.product));
        assert!(!is_identity_allowed(&cfg, el6021.vendor, el6021.product));
        assert!(!is_identity_allowed(&cfg, WAGO_VENDOR_ID, 0x0750_0354));
    }
}
