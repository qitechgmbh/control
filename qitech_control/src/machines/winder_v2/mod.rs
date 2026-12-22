use std::time::Duration;

use qitech_framework::MachineIdentification;
use qitech_framework::MachineInstanceIdentification;
use qitech_framework::machine::ActError;
use qitech_framework::machine::ActErrorImpact;
use qitech_framework::machine::ActErrorKind;
use qitech_framework::machine::ActResult;
use qitech_framework::machine::ConfigProperty;
use qitech_framework::machine::EtherCATOperational;
use qitech_framework::machine::Machine;
use qitech_framework::machine::MachineDescriptor;
use qitech_framework::machine::OperationCapability;
use qitech_framework::machine::StateProperty;
use qitech_framework::machine::SubscribeContext;
use qitech_framework::machine::SubscribeResult;
use qitech_framework::vendors;
use qitech_lib::units::Length;

use crate::machines::winder_v2::types::AutomaticActionSpoolAction;
use crate::machines::winder_v2::types::LaserSubscription;
use crate::machines::winder_v2::types::Mode;

mod build;
mod types;
mod utils;

mod traverse;
use traverse::Traverse;

mod puller;
use puller::Puller;

mod spool;
use spool::Spool;

mod tension_arm;
use tension_arm::TensionArm;

mod laser_pointer;
use laser_pointer::LaserPointer;

pub const VARIANT_REGULAR: usize = 0;
pub const VARIANT_7031_SPOOL: usize = 1;

#[allow(non_camel_case_types)]
pub type WinderV1_Regular = WinderV1<VARIANT_REGULAR>;

#[allow(non_camel_case_types)]
pub type WinderV1_7031_Spool = WinderV1<VARIANT_7031_SPOOL>;

const fn must_enter_standby(mode: Mode, ethercat_all_op: bool) -> bool {
    !ethercat_all_op && !matches!(mode, Mode::Standby)
}

const fn must_halt_spool_on_tension_arm_fault(mode: Mode) -> bool {
    matches!(mode, Mode::Wind)
}

pub struct WinderV1<const VARIANT: usize> {
    // ---- components ---
    spool: Spool,
    puller: Puller,
    traverse: Traverse,
    tension_arm: TensionArm,
    laser_pointer: LaserPointer,

    // --- state ---
    pub(super) mode: StateProperty<Mode>,
    pub(super) spool_automatic_action: SpoolAutomaticAction,
    pub(super) degraded_active: bool,
    pub(super) ethercat_all_op: EtherCATOperational,

    // --- subscriptions ---
    pub(super) laser_subscription: Option<LaserSubscription>,
}

impl MachineDescriptor for WinderV1<VARIANT_REGULAR> {
    const IDENTIFICATION: MachineIdentification = MachineIdentification {
        vendor_id: vendors::QITECH.id,
        machine_id: 2,
    };

    const SCHEMA: &'static str = include_str!("../../../schemas/winder_v1.yaml");
}

impl MachineDescriptor for WinderV1<VARIANT_7031_SPOOL> {
    const IDENTIFICATION: MachineIdentification = MachineIdentification {
        vendor_id: vendors::QITECH.id,
        machine_id: 98,
    };

    const SCHEMA: &'static str = include_str!("../../../schemas/winder_v1_7031_0030_spool.yaml");
}

impl<const VARIANT: usize> Machine for WinderV1<VARIANT> {
    fn act(&mut self, dt: Duration) -> ActResult {
        if must_enter_standby(self.mode.get(), self.ethercat_all_op.get()) {
            tracing::warn!(
                mode = ?self.mode.get(),
                "Winder EtherCAT subdevice left OP; switching to Standby"
            );
            return self.set_mode(Mode::Standby);
        }

        let mut degraded_error = self.tension_arm.update().err();
        let tension_arm_failed = degraded_error.is_some();

        if !tension_arm_failed {
            self.spool.update(dt, &self.puller, &self.tension_arm);
        } else if must_halt_spool_on_tension_arm_fault(self.mode.get()) {
            self.spool.halt_for_sensor_fault();
        }

        if let Err(kind) = self.puller.update(dt, self.laser_subscription.as_ref())
            && degraded_error.is_none()
        {
            degraded_error = Some(kind);
        }

        self.traverse.update(dt, self.spool.velocity.get());

        self.check_spool_automatic_action();

        if let Some(kind) = degraded_error {
            if !self.degraded_active {
                self.degraded_active = true;
                tracing::warn!(
                    error = ?kind,
                    "Winder entered degraded state during cyclic update"
                );
            }
            return Err(ActError {
                kind,
                impact: ActErrorImpact::Degraded,
            });
        } else if self.degraded_active {
            self.degraded_active = false;
            tracing::info!("Winder recovered from degraded state");
        }

        Ok(())
    }

    fn subscribe(&mut self, ctx: &mut SubscribeContext) -> SubscribeResult {
        self.laser_subscription = Some(LaserSubscription {
            ident: ctx.provider(),
            diameter: ctx.measurement("diameter")?,
            diameter_target: ctx.config("diameter.target")?,
        });

        Ok(())
    }

    fn unsubscribe(&mut self, ident: MachineInstanceIdentification) {
        if let Some(sub) = &mut self.laser_subscription
            && sub.ident == ident
        {
            self.laser_subscription = None;
        }
    }
}

impl<const VARIANT: usize> WinderV1<VARIANT> {
    fn can_activate_axes(&self) -> OperationCapability {
        if !self.ethercat_all_op.get() {
            return OperationCapability::forbidden("EtherCAT subdevice is not in OP");
        }

        OperationCapability::Allowed
    }

    fn can_wind(&self) -> OperationCapability {
        let axes = self.can_activate_axes();
        if !matches!(axes, OperationCapability::Allowed) {
            return axes;
        }

        if !self.tension_arm.zeroed() {
            return OperationCapability::forbidden("tension arm is not zeroed");
        }

        if !self.traverse.is_homed() {
            return OperationCapability::forbidden("traverse is not homed");
        }

        if self.traverse.is_homing() {
            return OperationCapability::forbidden("traverse is homing");
        }

        OperationCapability::Allowed
    }

    fn set_mode(&mut self, mode: Mode) -> ActResult {
        if !matches!(mode, Mode::Standby)
            && !matches!(self.can_activate_axes(), OperationCapability::Allowed)
        {
            tracing::warn!(
                ?mode,
                "Refusing Winder mode activation while EtherCAT subdevice is not in OP"
            );
            return Err(ActError {
                kind: ActErrorKind::Custom("EtherCAT subdevice is not in OP".to_string()),
                impact: ActErrorImpact::Degraded,
            });
        }
        let previous_mode = self.mode.get();
        if self.mode.set(mode) {
            tracing::info!(from = ?previous_mode, to = ?mode, "Winder mode changed");
        }
        self.spool.set_mode(mode.into());
        self.puller.set_mode(mode.into());

        if let Err(kind) = self.traverse.set_mode(mode.into()) {
            return Err(ActError {
                kind,
                impact: ActErrorImpact::Degraded,
            });
        }

        Ok(())
    }

    fn check_spool_automatic_action(&mut self) {
        if !matches!(self.mode.get(), Mode::Wind) {
            return;
        }
        let action = self.spool_automatic_action.mode.get();
        if matches!(action, AutomaticActionSpoolAction::NoAction) {
            return;
        }

        let target = self.spool_automatic_action.target_length.get();
        let progress = self.spool.progress.get();

        if progress >= target {
            let new_mode = match action {
                AutomaticActionSpoolAction::Hold => Mode::Hold,
                AutomaticActionSpoolAction::Pull => Mode::Pull,
                AutomaticActionSpoolAction::NoAction => return,
            };

            if !matches!(self.can_activate_axes(), OperationCapability::Allowed) {
                return;
            }
            if let Err(err) = self.set_mode(new_mode) {
                tracing::warn!(
                    ?new_mode,
                    ?err,
                    "Failed to apply spool automatic action mode"
                );
            }
        }
    }
}

pub struct SpoolAutomaticAction {
    pub target_length: ConfigProperty<Length>,
    pub mode: ConfigProperty<AutomaticActionSpoolAction>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn losing_op_forces_every_active_mode_into_standby() {
        for mode in [Mode::Hold, Mode::Pull, Mode::Wind] {
            assert!(must_enter_standby(mode, false), "{mode:?}");
            assert!(!must_enter_standby(mode, true), "{mode:?}");
        }
        assert!(!must_enter_standby(Mode::Standby, false));
    }

    #[test]
    fn tension_arm_fault_halts_the_spool_while_winding() {
        assert!(must_halt_spool_on_tension_arm_fault(Mode::Wind));
    }
}
