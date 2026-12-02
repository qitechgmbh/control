use std::fmt;

use qitech_framework::EnumProperty;
use qitech_framework::MachineIdentification;
use qitech_framework::machine::ActResult;
use qitech_framework::machine::ConfigProperty;
use qitech_framework::machine::EventEmitter;
use qitech_framework::machine::MachineDescriptor;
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
pub const VARIANT_V1: usize = 0;
/// The 2026 Aquapath: only the right reservoir has a heater, the left one can only cool.
pub const VARIANT_V2: usize = 1;

pub type AquapathV1 = Aquapath<VARIANT_V1>;
pub type AquapathV2 = Aquapath<VARIANT_V2>;

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq, Eq, Default, EnumProperty)]
pub enum AquapathV1Mode {
    #[default]
    Standby,
    Auto,
}

impl fmt::Display for AquapathV1Mode {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{self:?}")
    }
}

/// Both variants share the terminals, the controllers and the schema body; they differ
/// only in identification and in whether the left reservoir has a heater.
pub struct Aquapath<const VARIANT: usize> {
    mode: AquapathV1Mode,
    mode_state: StateProperty<AquapathV1Mode>,
    ambient_temperature_calibration: ThermodynamicTemperature,
    ambient_temperature_calibration_config: ConfigProperty<f64>,
    left: Reservoir,
    right: Reservoir,
    notice_event_emitter: EventEmitter<NoticeEvent>,
}

impl MachineDescriptor for AquapathV1 {
    const IDENTIFICATION: MachineIdentification = MachineIdentification {
        vendor_id: vendors::QITECH.id,
        machine_id: 9,
    };

    const SCHEMA: &'static str = include_str!("../../../schemas/aquapath_v1.yaml");
}

impl MachineDescriptor for AquapathV2 {
    const IDENTIFICATION: MachineIdentification = MachineIdentification {
        vendor_id: vendors::QITECH.id,
        machine_id: 11,
    };

    const SCHEMA: &'static str = include_str!("../../../schemas/aquapath_v2.yaml");
}

impl<const VARIANT: usize> fmt::Display for Aquapath<VARIANT> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match VARIANT {
            VARIANT_V2 => write!(f, "AquapathV2"),
            _ => write!(f, "AquapathV1"),
        }
    }
}

impl<const VARIANT: usize> Aquapath<VARIANT> {
    pub const DEFAULT_PID_KP: f64 = 0.16;
    pub const DEFAULT_PID_KI: f64 = 0.02;
    pub const DEFAULT_PID_KD: f64 = 0.0;

    /// Whether the left reservoir has a heating element. The right one always does.
    pub const LEFT_CAN_HEAT: bool = VARIANT != VARIANT_V2;

    fn reservoirs_mut(&mut self) -> [&mut Reservoir; 2] {
        [&mut self.left, &mut self.right]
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

    use super::AquapathV1;
    use super::AquapathV2;

    /// The variants register the same properties, are validated by `#[machine_build]`
    /// against the V1 schema only, and share one legacy adapter, so everything below the
    /// identification block has to stay identical.
    #[test]
    fn variant_schemas_differ_only_in_identification() {
        fn body(schema: &str) -> &str {
            let start = schema
                .find("\nmeasurements:")
                .expect("schema has a measurements section");
            &schema[start..]
        }

        assert_eq!(body(AquapathV1::SCHEMA), body(AquapathV2::SCHEMA));
    }
}
