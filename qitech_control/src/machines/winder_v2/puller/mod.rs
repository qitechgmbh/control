use std::cell::RefCell;
use std::rc::Rc;
use std::time::Duration;
use std::time::Instant;

use qitech_control_core::controllers::second_degree_motion::LinearJerkSpeedControllerDT;
use qitech_control_core::converters::linear_step_converter::LinearStepConverter;
use qitech_framework::machine::ActErrorKind;
use qitech_framework::machine::BuildContext;
use qitech_framework::machine::BuildResult;
use qitech_framework::machine::ConfigProperty;
use qitech_framework::machine::Measurement;
use qitech_framework::machine::StateProperty;
use qitech_lib::ethercat_hal::io::stepper_velocity_el70x1::StepperVelocityEL70x1Device;
use qitech_lib::units::Acceleration;
use qitech_lib::units::AngularVelocity;
use qitech_lib::units::ConstZero;
use qitech_lib::units::Jerk;
use qitech_lib::units::Length;
use qitech_lib::units::Velocity;
use qitech_lib::units::acceleration::meter_per_minute_per_second;
use qitech_lib::units::jerk::meter_per_minute_per_second_squared;
use qitech_lib::units::length::centimeter;
use qitech_lib::units::velocity::meter_per_minute;

use crate::machines::winder_v2::stepper_recovery::AxisEnableRecovery;
use crate::machines::winder_v2::stepper_recovery::poll_axis_enable_recovery;
use crate::machines::winder_v2::types::LaserSubscription;
use crate::types::RotationDirection;

mod types;
use types::GearRatio;
use types::Mode;
use types::SpeedControlAlgorithm;

mod speed_controller;
use speed_controller::SpeedController;

pub struct Puller {
    // --- hardware ---
    device: Rc<RefCell<dyn StepperVelocityEL70x1Device>>,

    // --- config properties ---
    direction: ConfigProperty<RotationDirection>,
    gear_ratio: ConfigProperty<GearRatio>,

    // --- state properties ---
    mode: StateProperty<Mode>,

    // --- measurements ---
    speed: Measurement<Velocity>,

    /// Computes the target linear speed.
    speed_controller: SpeedController,

    /// Applies acceleration and jerk limits to the target speed.
    acceleration_controller: LinearJerkSpeedControllerDT,

    /// Converts the limited linear speed to angular speed.
    converter: LinearStepConverter,

    /// Rising-edge re-enable recovery controller.
    recovery: AxisEnableRecovery,
}

// --- init ---
impl Puller {
    pub fn init<const VARIANT: usize>(
        ctx: &mut BuildContext,
        device: Rc<RefCell<dyn StepperVelocityEL70x1Device>>,
    ) -> BuildResult<Self> {
        let speed = Velocity::new::<meter_per_minute>(50.0);
        let acceleration = Acceleration::new::<meter_per_minute_per_second>(5.0);
        let jerk = Jerk::new::<meter_per_minute_per_second_squared>(10.0);

        let acceleration_controller =
            LinearJerkSpeedControllerDT::new_simple(Some(speed), acceleration, jerk);

        let converter = LinearStepConverter::from_diameter(
            // Assuming 200 steps per revolution for the puller stepper,
            200,
            // 8cm diameter of the puller wheel
            Length::new::<centimeter>(8.0),
        );

        let instance = Self {
            device,
            direction: ctx
                .config::<RotationDirection>("puller.direction")
                .build()?,
            gear_ratio: ctx.config::<GearRatio>("puller.gear_ratio").build()?,
            mode: ctx.state::<Mode>("puller.mode").build()?,
            speed: ctx
                .measurement::<meter_per_minute>("puller.speed")
                .build()?,
            speed_controller: SpeedController::new::<VARIANT>(ctx)?,
            acceleration_controller,
            converter,
            recovery: AxisEnableRecovery::from_env(),
        };

        Ok(instance)
    }
}

// --- public api ---
impl Puller {
    pub fn set_mode(&mut self, mode: Mode) {
        if self.mode.set(mode) {
            let enabled = match self.mode.get() {
                Mode::Standby => false,
                Mode::Hold | Mode::Pull => true,
            };

            tracing::info!(?mode, enabled, "Winder puller mode changed");
            self.device.borrow_mut().set_enabled(Self::PORT, enabled);
            if !enabled {
                self.recovery.on_disabled();
            }
        }
    }

    pub fn poll_enable_recovery(&mut self, now: Instant) -> Option<&'static str> {
        let wanted_enabled = !matches!(self.mode.get(), Mode::Standby);
        let speed = &mut self.speed;
        poll_puller_recovery(
            &mut self.recovery,
            &self.device,
            &mut self.acceleration_controller,
            &self.converter,
            wanted_enabled,
            now,
            || {
                speed.set(Velocity::ZERO);
            },
        )
    }

    pub fn update(
        &mut self,
        dt: Duration,
        laser_subscription: Option<&LaserSubscription>,
    ) -> Result<(), ActErrorKind> {
        self.update_speed(dt, laser_subscription);
        self.update_device()?;
        Ok(())
    }

    fn update_speed(&mut self, dt: Duration, laser_subscription: Option<&LaserSubscription>) {
        // --- update the speed controller ---
        self.speed_controller
            .update(dt, self.speed.get(), laser_subscription);

        // --- only use the target speed if we are actually pulling ---
        let speed_target = match self.mode.get() {
            Mode::Pull => {
                let mut speed_target = self.speed_controller.speed_target();
                speed_target *= self.gear_ratio.get().multiplier();
                speed_target *= self.direction.get().modifier();
                speed_target
            }

            _ => Velocity::ZERO,
        };

        // --- apply acceleration to target speed to get output speed ---
        let speed = self.acceleration_controller.update(dt, speed_target);

        // --- apply ---
        self.speed.set(speed);
    }

    pub fn speed(&self) -> Velocity {
        self.speed.get()
    }

    pub fn angular_velocity(&self) -> AngularVelocity {
        self.converter
            .velocity_to_angular_velocity(self.speed.get())
    }
}

// --- internals ---
impl Puller {
    const PORT: usize = 0;
    fn update_device(&mut self) -> Result<(), ActErrorKind> {
        let angular_velocity = self.angular_velocity();
        let steps_per_second = self.converter.angular_velocity_to_steps(angular_velocity);

        self.device
            .borrow_mut()
            .set_speed(Self::PORT, steps_per_second)
            .map_err(|e| ActErrorKind::Custom(e.to_string()))
    }
}

fn poll_puller_recovery(
    recovery: &mut AxisEnableRecovery,
    device: &Rc<RefCell<dyn StepperVelocityEL70x1Device>>,
    acceleration_controller: &mut LinearJerkSpeedControllerDT,
    converter: &LinearStepConverter,
    wanted_enabled: bool,
    now: Instant,
    on_zero_speed: impl FnOnce(),
) -> Option<&'static str> {
    let outcome = poll_axis_enable_recovery(
        recovery,
        device,
        Puller::PORT,
        "puller",
        wanted_enabled,
        now,
    );
    if outcome.re_enabled {
        let _ = acceleration_controller.reset(Velocity::ZERO);
        on_zero_speed();
        let steps_per_second = converter
            .angular_velocity_to_steps(converter.velocity_to_angular_velocity(Velocity::ZERO));
        if let Err(err) = device
            .borrow_mut()
            .set_speed(Puller::PORT, steps_per_second)
        {
            tracing::warn!(
                ?err,
                "Failed to zero puller velocity on stepper rising-edge re-enable"
            );
        }
        tracing::info!(
            "Reset puller S-curve velocity ramp to zero after stepper rising-edge re-enable"
        );
    }
    outcome.trip_reason
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::machines::winder_v2::stepper_recovery::AxisRecoveryConfig;
    use qitech_lib::ethercat_hal::shared_config::el70x1::EL70x1OperationMode;
    use qitech_lib::ethercat_hal_devices::NewEthercatDevice;
    use qitech_lib::ethercat_hal_devices::beckhoff_modules::el7031::EL7031;

    #[test]
    fn puller_reenable_zeros_device_velocity_and_restarts_ramp() {
        let max_speed = Velocity::new::<meter_per_minute>(50.0);
        let acceleration = Acceleration::new::<meter_per_minute_per_second>(5.0);
        let jerk = Jerk::new::<meter_per_minute_per_second_squared>(10.0);
        let mut acceleration_controller =
            LinearJerkSpeedControllerDT::new_simple(Some(max_speed), acceleration, jerk);
        let converter = LinearStepConverter::from_diameter(200, Length::new::<centimeter>(8.0));

        let mut dev = EL7031::new();
        dev.configuration.stm_features.operation_mode = EL70x1OperationMode::DirectVelocity;
        let el7031 = Rc::new(RefCell::new(dev));
        let device: Rc<RefCell<dyn StepperVelocityEL70x1Device>> = el7031.clone();

        let target = Velocity::new::<meter_per_minute>(10.0);
        let mut reported_speed = Velocity::ZERO;
        for _ in 0..3_000 {
            reported_speed = acceleration_controller.update(Duration::from_millis(1), target);
        }
        assert!(reported_speed > Velocity::new::<meter_per_minute>(9.5));

        let steps = converter
            .angular_velocity_to_steps(converter.velocity_to_angular_velocity(reported_speed));
        device.borrow_mut().set_enabled(Puller::PORT, true);
        device
            .borrow_mut()
            .set_speed(Puller::PORT, steps)
            .expect("initial speed write");
        assert!(device.borrow().get_output(Puller::PORT).unwrap().velocity > 0);
        assert!(device.borrow().get_output(Puller::PORT).unwrap().enable);

        let mut recovery = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();

        {
            let mut d = el7031.borrow_mut();
            let st = d.txpdo.stm_status.as_mut().unwrap();
            st.ready_to_enable = true;
            st.ready = true;
            st.error = false;
        }
        assert_eq!(
            poll_puller_recovery(
                &mut recovery,
                &device,
                &mut acceleration_controller,
                &converter,
                true,
                t0,
                || reported_speed = Velocity::ZERO,
            ),
            None
        );

        // Drive loses ready state -> starts 20 ms debounce
        el7031.borrow_mut().txpdo.stm_status.as_mut().unwrap().ready = false;
        assert_eq!(
            poll_puller_recovery(
                &mut recovery,
                &device,
                &mut acceleration_controller,
                &converter,
                true,
                t0 + Duration::from_millis(5),
                || reported_speed = Velocity::ZERO,
            ),
            None
        );

        // At 20 ms debounce -> pulses enable low
        assert_eq!(
            poll_puller_recovery(
                &mut recovery,
                &device,
                &mut acceleration_controller,
                &converter,
                true,
                t0 + Duration::from_millis(25),
                || reported_speed = Velocity::ZERO,
            ),
            None
        );
        assert!(!device.borrow().get_output(Puller::PORT).unwrap().enable);

        // At 120 ms low pulse -> rising edge sets enable = true and zeros speed + RxPDO velocity
        assert_eq!(
            poll_puller_recovery(
                &mut recovery,
                &device,
                &mut acceleration_controller,
                &converter,
                true,
                t0 + Duration::from_millis(145),
                || reported_speed = Velocity::ZERO,
            ),
            None
        );
        let out = device.borrow().get_output(Puller::PORT).unwrap();
        assert!(out.enable);
        assert_eq!(out.velocity, 0);
        assert_eq!(reported_speed, Velocity::ZERO);

        // Next 1 ms tick ramps smoothly upward from 0 instead of jumping to full speed
        let next_speed = acceleration_controller.update(Duration::from_millis(1), target);
        assert!(next_speed > Velocity::ZERO);
        assert!(next_speed < Velocity::new::<meter_per_minute>(1.0));
    }
}
