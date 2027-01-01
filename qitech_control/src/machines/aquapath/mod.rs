use std::fmt;

use qitech_framework::EnumProperty;
use qitech_framework::MachineIdentification;
use qitech_framework::machine::ActResult;
use qitech_framework::machine::ConfigProperty;
use qitech_framework::machine::EtherCATOperational;
use qitech_framework::machine::EventEmitter;
use qitech_framework::machine::MachineDescriptor;
use qitech_framework::machine::OperationCapability;
use qitech_framework::machine::StateProperty;
use qitech_framework::units::ThermodynamicTemperature;
use qitech_framework::units::thermodynamic_temperature::degree_celsius;
use qitech_framework::vendors;
use serde::Deserialize;
use serde::Serialize;

use crate::machines::aquapath::api::NoticeEvent;
use crate::machines::aquapath::controller::ControlResetReason;
use crate::machines::aquapath::controller::ControllerNotice;
use crate::machines::aquapath::reservoir::Reservoir;

pub mod act;
pub mod api;
pub mod controller;
pub mod new;
pub mod reservoir;

/// The 2025 Aquapath: both reservoirs heat and cool.
pub type AquapathDualHeated = Aquapath<true>;
/// The 2026 Aquapath: only the right reservoir has a heater, the left one can only cool.
pub type AquapathSingleHeated = Aquapath<false>;

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq, Eq, Default, EnumProperty)]
pub enum AquapathV1Mode {
    #[default]
    Standby,
    Auto,
}

#[derive(Debug, PartialEq, Eq)]
enum OpSafetyAction {
    None,
    EnterStandby,
    StopPumps,
}

const fn op_safety_action(
    mode: &AquapathV1Mode,
    ethercat_all_op: bool,
    is_pump_requested: bool,
) -> OpSafetyAction {
    match mode {
        _ if ethercat_all_op => OpSafetyAction::None,
        AquapathV1Mode::Auto => OpSafetyAction::EnterStandby,
        AquapathV1Mode::Standby if is_pump_requested => OpSafetyAction::StopPumps,
        AquapathV1Mode::Standby => OpSafetyAction::None,
    }
}

impl fmt::Display for AquapathV1Mode {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{self:?}")
    }
}

/// `LEFT_HEATED` is the only difference between the variants (besides identification).
pub struct Aquapath<const LEFT_HEATED: bool> {
    mode: AquapathV1Mode,
    mode_state: StateProperty<AquapathV1Mode>,
    ambient_temperature_calibration: ThermodynamicTemperature,
    ambient_temperature_calibration_config: ConfigProperty<f64>,
    left: Reservoir,
    right: Reservoir,
    notice_event_emitter: EventEmitter<NoticeEvent>,
    ethercat_all_op: EtherCATOperational,
}

impl MachineDescriptor for AquapathDualHeated {
    const IDENTIFICATION: MachineIdentification = MachineIdentification {
        vendor_id: vendors::QITECH.id,
        machine_id: 9,
    };
    const SCHEMA: &'static str = include_str!("../../../schemas/aquapath_dual_heated.yaml");
}

impl MachineDescriptor for AquapathSingleHeated {
    const IDENTIFICATION: MachineIdentification = MachineIdentification {
        vendor_id: vendors::QITECH.id,
        machine_id: 11,
    };
    const SCHEMA: &'static str = include_str!("../../../schemas/aquapath_single_heated.yaml");
}

impl<const LEFT_HEATED: bool> fmt::Display for Aquapath<LEFT_HEATED> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match LEFT_HEATED {
            true => write!(f, "AquapathDualHeated"),
            false => write!(f, "AquapathSingleHeated"),
        }
    }
}

impl<const LEFT_HEATED: bool> Aquapath<LEFT_HEATED> {
    pub const DEFAULT_PID_KP: f64 = 0.16;
    pub const DEFAULT_PID_KI: f64 = 0.02;
    pub const DEFAULT_PID_KD: f64 = 0.0;

    fn reservoirs_mut(&mut self) -> [&mut Reservoir; 2] {
        [&mut self.left, &mut self.right]
    }

    fn require_ethercat_op(&self) -> OperationCapability {
        if !self.ethercat_all_op.get() {
            return OperationCapability::forbidden("EtherCAT subdevice is not in OP");
        }
        OperationCapability::Allowed
    }

    fn enforce_ethercat_op_safety(&mut self) -> ActResult {
        let is_pump_requested = self.left.is_pump_requested() || self.right.is_pump_requested();
        match op_safety_action(&self.mode, self.ethercat_all_op.get(), is_pump_requested) {
            OpSafetyAction::None => Ok(()),
            OpSafetyAction::EnterStandby => {
                tracing::warn!(
                    "EtherCAT subdevice left OP while in Auto mode; switching to Standby"
                );
                self.switch_to_standby()
            }
            OpSafetyAction::StopPumps => {
                tracing::warn!(
                    "EtherCAT subdevice left OP while manual pump requested; stopping pumps"
                );
                for reservoir in self.reservoirs_mut() {
                    reservoir.set_should_pump(false);
                }
                Ok(())
            }
        }
    }

    fn switch_to_standby(&mut self) -> ActResult {
        if self.mode == AquapathV1Mode::Auto {
            for reservoir in self.reservoirs_mut() {
                reservoir.enter_standby();
            }
        }
        self.mode = AquapathV1Mode::Standby;
        Ok(())
    }

    fn switch_to_auto(&mut self) -> ActResult {
        if self.mode == AquapathV1Mode::Standby {
            for reservoir in self.reservoirs_mut() {
                reservoir.enter_auto();
            }
        }
        self.mode = AquapathV1Mode::Auto;
        Ok(())
    }

    /// Thermal safety timing may only be retuned while nothing is running.
    fn allows_safety_config_changes(&self) -> bool {
        self.mode == AquapathV1Mode::Standby
    }

    /// Targets may not be set below ambient: the loop has no way to cool beneath it.
    /// Both reservoirs share the same hard limits, so either one can supply them.
    fn min_settable_temperature(&self) -> ThermodynamicTemperature {
        let ambient = self.ambient_temperature_calibration.get::<degree_celsius>();
        let min = self.left.min_temperature().get::<degree_celsius>();
        let max = self.left.max_temperature().get::<degree_celsius>();
        ThermodynamicTemperature::new::<degree_celsius>(ambient.max(min).min(max))
    }

    fn set_ambient_temperature_calibration(&mut self, ambient_temperature: f64) {
        let clamped = ambient_temperature
            .max(self.left.min_temperature().get::<degree_celsius>())
            .min(self.left.max_temperature().get::<degree_celsius>());
        self.ambient_temperature_calibration =
            ThermodynamicTemperature::new::<degree_celsius>(clamped);

        // Enforce the new minimum on targets that were already configured.
        let min_settable = self.min_settable_temperature();
        for reservoir in self.reservoirs_mut() {
            reservoir.raise_target_to(min_settable);
        }
    }

    fn emit_pending_notices(&mut self) {
        let pending: Vec<_> = self
            .reservoirs_mut()
            .into_iter()
            .flat_map(|reservoir| {
                let label = reservoir.label();
                reservoir
                    .drain_notices()
                    .into_iter()
                    .map(move |notice| (label, notice))
            })
            .collect();

        for (label, notice) in pending {
            self.emit_controller_notice(label, notice);
        }
    }

    fn emit_controller_notice(&mut self, side_label: &str, notice: ControllerNotice) {
        let (title, message) = match notice {
            ControllerNotice::ControlReset(reason) => {
                let message = match reason {
                    ControlResetReason::TargetTemperatureChanged => {
                        "Target temperature changed. PID control state and heater PWM timing were reset."
                    }
                    ControlResetReason::HeatingToleranceChanged => {
                        "Heating tolerance changed. PID control state and heater PWM timing were reset."
                    }
                    ControlResetReason::CoolingToleranceChanged => {
                        "Cooling tolerance changed. PID control state and heater PWM timing were reset."
                    }
                    ControlResetReason::PidParametersChanged => {
                        "PID settings changed. PID control state and heater PWM timing were reset."
                    }
                    ControlResetReason::PumpCommandChanged => {
                        "Pump command changed. PID control state and heater PWM timing were reset."
                    }
                };
                (format!("{side_label}: Thermal Control Reset"), message)
            }
            ControllerNotice::PumpStoppedLowFlow => (
                format!("{side_label}: Pump Turned Off"),
                "Flow fell below the minimum thermal threshold while the pump was enabled. The pump was turned off and PID control state was reset.",
            ),
        };

        self.notice_event_emitter.emit(&NoticeEvent {
            title,
            message: message.to_owned(),
        });
    }
}

#[cfg(test)]
mod tests {
    use qitech_framework::machine::MachineDescriptor;

    use super::AquapathDualHeated;
    use super::AquapathSingleHeated;
    use super::AquapathV1Mode;
    use super::OpSafetyAction;
    use super::op_safety_action;

    #[test]
    fn losing_op_leaves_auto_and_stops_manual_pumps() {
        for is_pump_requested in [false, true] {
            assert_eq!(
                op_safety_action(&AquapathV1Mode::Auto, false, is_pump_requested),
                OpSafetyAction::EnterStandby
            );
            for mode in [AquapathV1Mode::Auto, AquapathV1Mode::Standby] {
                assert_eq!(
                    op_safety_action(&mode, true, is_pump_requested),
                    OpSafetyAction::None
                );
            }
        }
        assert_eq!(
            op_safety_action(&AquapathV1Mode::Standby, false, true),
            OpSafetyAction::StopPumps
        );
        assert_eq!(
            op_safety_action(&AquapathV1Mode::Standby, false, false),
            OpSafetyAction::None
        );
    }

    /// Both variants register the same properties and `#[machine_build]` only checks the
    /// dual-heated schema, so the schemas may differ only in `identification`.
    #[test]
    fn schemas_differ_only_in_identification() {
        let body = |schema: &'static str| schema.split_once("\nmeasurements:").unwrap().1;
        assert_eq!(
            body(AquapathDualHeated::SCHEMA),
            body(AquapathSingleHeated::SCHEMA)
        );
    }
}
