mod config;
mod cooling;
mod heater;
mod io;
mod pump;
mod timing;

use std::cell::RefCell;
use std::rc::Rc;
use std::time::Duration;
use std::time::Instant;

pub use config::ControllerConfig;
pub use config::CoolingMode;
pub use config::PidGains;
use cooling::CoolingController;
use heater::HeaterController;
use io::DwellRelay;
use io::FanOutput;
use io::FlowSensor;
use io::Relay;
use io::TemperatureSensor;
use pump::PumpController;
use qitech_lib::ethercat_hal::io::analog_input::AnalogInputDevice;
use qitech_lib::ethercat_hal::io::analog_output::AnalogOutputDevice;
use qitech_lib::ethercat_hal::io::digital_output::DigitalOutputDevice;
use qitech_lib::units::AngularVelocity;
use qitech_lib::units::ThermodynamicTemperature;
use qitech_lib::units::VolumeRate;
use qitech_lib::units::thermodynamic_temperature::degree_celsius;

/// Why the accumulated control history was thrown away.
#[derive(Debug, Clone, Copy)]
pub enum ControlResetReason {
    TargetTemperatureChanged,
    HeatingToleranceChanged,
    CoolingToleranceChanged,
    PidParametersChanged,
    PumpCommandChanged,
}

/// Something the operator should be told about, drained once per act cycle.
#[derive(Debug, Clone, Copy)]
pub enum ControllerNotice {
    ControlReset(ControlResetReason),
    PumpStoppedLowFlow,
}

/// The devices and ports making up one side's half of the hardware.
///
/// Named fields rather than a long positional argument list: the ports are all `usize`
/// and swapping two of them silently drives the wrong relay.
pub struct ControllerHardware {
    pub relays: Rc<RefCell<dyn DigitalOutputDevice>>,
    pub fan: Rc<RefCell<dyn AnalogOutputDevice>>,
    pub sensor: Rc<RefCell<dyn AnalogInputDevice>>,
    pub pump_relay_port: usize,
    /// `None` for a loop without a heating element: it can only cool.
    pub heating_relay_port: Option<usize>,
    pub cooling_relay_port: usize,
    pub fan_port: usize,
    pub flow_sensor_port: usize,
    pub temperature_sensor_port: usize,
}

/// What the loop wants this cycle, once the error is compared against the tolerances.
enum Demand {
    Heat,
    Cool,
    Hold,
}

/// One reservoir loop: a pump, a heating element and a fan, kept at a target temperature.
///
/// The safety ordering the whole thing exists to guarantee is that heat is never applied
/// without proven flow, and that flow always outlives the heat it has to carry away.
pub struct Controller {
    config: ControllerConfig,

    pump: PumpController,
    heater: HeaterController,
    cooling: CoolingController,
    temperature_sensor: TemperatureSensor,

    target_temperature: ThermodynamicTemperature,
    current_temperature: ThermodynamicTemperature,
    heating_tolerance: ThermodynamicTemperature,
    cooling_tolerance: ThermodynamicTemperature,
    heating_allowed: bool,

    last_update: Instant,
    notices: Vec<ControllerNotice>,
}

impl Controller {
    pub fn new(
        hardware: ControllerHardware,
        config: ControllerConfig,
        gains: PidGains,
        target_temperature: ThermodynamicTemperature,
        max_revolutions: AngularVelocity,
    ) -> Self {
        let now = Instant::now();

        let pump = PumpController::new(
            Relay::new(hardware.relays.clone(), hardware.pump_relay_port),
            FlowSensor::new(hardware.sensor.clone(), hardware.flow_sensor_port),
        );

        let heater = HeaterController::new(
            hardware
                .heating_relay_port
                .map(|port| DwellRelay::new(hardware.relays.clone(), port, now)),
            gains,
        );

        let cooling = CoolingController::new(
            DwellRelay::new(hardware.relays.clone(), hardware.cooling_relay_port, now),
            FanOutput::new(hardware.fan, hardware.fan_port),
            max_revolutions,
        );

        Self {
            pump,
            heater,
            cooling,
            temperature_sensor: TemperatureSensor::new(
                hardware.sensor,
                hardware.temperature_sensor_port,
            ),
            target_temperature,
            current_temperature: ThermodynamicTemperature::new::<degree_celsius>(25.0),
            heating_tolerance: config.heating_tolerance,
            cooling_tolerance: config.cooling.tolerance,
            heating_allowed: false,
            last_update: now,
            notices: Vec::new(),
            config,
        }
    }

    // --- readings and actuator state ---

    pub fn temperature(&self) -> ThermodynamicTemperature {
        self.current_temperature
    }

    pub fn target_temperature(&self) -> ThermodynamicTemperature {
        self.target_temperature
    }

    pub fn min_temperature(&self) -> ThermodynamicTemperature {
        self.config.min_temperature
    }

    /// Highest target that may be set. The hard limit sits above it.
    pub fn max_target_temperature(&self) -> ThermodynamicTemperature {
        self.config.max_target_temperature
    }

    pub fn heating_tolerance(&self) -> ThermodynamicTemperature {
        self.heating_tolerance
    }

    pub fn cooling_tolerance(&self) -> ThermodynamicTemperature {
        self.cooling_tolerance
    }

    pub fn flow(&self) -> VolumeRate {
        self.pump.flow()
    }

    /// Whether this loop has a heating element at all.
    pub fn can_heat(&self) -> bool {
        self.heater.is_installed()
    }

    pub fn is_heating(&self) -> bool {
        self.heater.is_on()
    }

    pub fn should_pump(&self) -> bool {
        self.pump.is_requested()
    }

    pub fn cooling_mode(&self) -> Option<CoolingMode> {
        self.cooling.mode()
    }

    pub fn revolutions(&self) -> AngularVelocity {
        self.cooling.revolutions()
    }

    pub fn power(&self) -> f64 {
        self.heater.power(&self.config)
    }

    pub fn total_energy(&self) -> f64 {
        self.heater.total_energy()
    }

    // --- permissions and setpoints ---

    pub fn allow_pump(&mut self) {
        self.pump.allow();
    }

    /// A loop without a heating element never gets permission, which keeps it out of
    /// every heating path (startup wait included) and leaves it cooling only.
    pub fn allow_heating(&mut self) {
        self.heating_allowed = self.can_heat();
    }

    pub fn disallow_heating(&mut self) {
        self.heating_allowed = false;
    }

    pub fn allow_cooling(&mut self) {
        self.cooling.allow();
    }

    /// Cuts cooling now and withdraws permission to restart it.
    pub fn disable_cooling(&mut self) {
        self.cooling.force_off(Instant::now());
        self.cooling.disallow();
    }

    pub fn set_should_pump(&mut self, should_pump: bool) {
        if self.pump.set_requested(should_pump) {
            self.reset_control(ControlResetReason::PumpCommandChanged);
        }
    }

    pub fn set_target_temperature(&mut self, temperature: ThermodynamicTemperature) {
        self.reset_control(ControlResetReason::TargetTemperatureChanged);
        self.target_temperature = temperature;
    }

    pub fn set_max_revolutions(&mut self, revolutions: AngularVelocity) {
        self.cooling.set_max_revolutions(revolutions);
    }

    pub fn set_heating_tolerance(&mut self, tolerance: ThermodynamicTemperature) {
        self.heating_tolerance = tolerance;
        self.reset_control(ControlResetReason::HeatingToleranceChanged);
    }

    pub fn set_cooling_tolerance(&mut self, tolerance: ThermodynamicTemperature) {
        self.cooling_tolerance = tolerance;
        self.reset_control(ControlResetReason::CoolingToleranceChanged);
    }

    // --- pid tuning ---

    pub fn pid_kp(&self) -> f64 {
        self.heater.kp()
    }

    pub fn pid_ki(&self) -> f64 {
        self.heater.ki()
    }

    pub fn pid_kd(&self) -> f64 {
        self.heater.kd()
    }

    pub fn set_pid_kp(&mut self, kp: f64) {
        self.heater
            .configure_pid(self.heater.ki(), kp, self.heater.kd());
        self.reset_control(ControlResetReason::PidParametersChanged);
    }

    pub fn set_pid_ki(&mut self, ki: f64) {
        self.heater
            .configure_pid(ki, self.heater.kp(), self.heater.kd());
        self.reset_control(ControlResetReason::PidParametersChanged);
    }

    pub fn set_pid_kd(&mut self, kd: f64) {
        self.heater
            .configure_pid(self.heater.ki(), self.heater.kp(), kd);
        self.reset_control(ControlResetReason::PidParametersChanged);
    }

    // --- thermal safety timing ---

    pub fn thermal_flow_settle_duration(&self) -> Duration {
        self.config.thermal_flow_settle_duration
    }

    pub fn set_thermal_flow_settle_duration(&mut self, duration: Duration) {
        self.config.thermal_flow_settle_duration = duration;
    }

    pub fn pump_cooldown_min_temperature(&self) -> ThermodynamicTemperature {
        self.config.pump_cooldown_min_temperature
    }

    pub fn set_pump_cooldown_min_temperature(&mut self, temperature: ThermodynamicTemperature) {
        self.config.pump_cooldown_min_temperature = temperature;
    }

    pub fn pump_cooldown_remaining(&self, now: Instant) -> Duration {
        self.pump.cooldown_remaining(now, &self.config)
    }

    pub fn is_pump_cooldown_active(&self, now: Instant) -> bool {
        self.pump.is_cooling_down(now, &self.config)
    }

    pub fn heating_startup_wait_remaining(&self, now: Instant) -> Duration {
        self.pump.settle_remaining(now, &self.config)
    }

    /// The loop wants heat and has flow, but that flow has not been steady long enough yet.
    pub fn is_heating_startup_wait_active(&self, now: Instant) -> bool {
        self.heating_allowed
            && !self.heater.is_on()
            && self.error() > self.heating_tolerance.get::<degree_celsius>()
            && self.pump.is_delivering()
            && self.pump.has_thermal_flow(&self.config)
            && !self.pump.flow_is_settled(now, &self.config)
    }

    pub fn drain_notices(&mut self) -> Vec<ControllerNotice> {
        std::mem::take(&mut self.notices)
    }

    // --- control loop ---

    pub fn update(&mut self, now: Instant) {
        let dt = now.duration_since(self.last_update).as_secs_f64();
        self.last_update = now;

        // The pump needs to know whether there is residual heat to flush before it may
        // stop, so this is sampled before the pump acts on the standby request.
        let heater_recently_active = self.heater.was_recently_active(now, &self.config);
        let outcome = self.pump.update(now, &self.config, heater_recently_active);
        if outcome.control_reset {
            self.reset_control(ControlResetReason::PumpCommandChanged);
        }
        if outcome.low_flow_trip {
            self.notices.push(ControllerNotice::PumpStoppedLowFlow);
        }

        self.current_temperature = self.temperature_sensor.read();
        self.enforce_hard_limits(now);

        let error = self.error();

        // Heat may only ever be applied to a loop with proven, settled flow. This is
        // enforced ahead of the demand branch on purpose: losing flow has to cut the
        // element whatever the loop happens to want, and the demand branch is chosen by
        // temperature alone — flow can just as easily fail while sitting in the deadband.
        if !self.may_heat(now) {
            self.heater.force_off(now);
        }

        match self.demand(error) {
            Demand::Heat => self.run_heating(error, now, dt),
            Demand::Cool => self.run_cooling(now),
            Demand::Hold => self.run_deadband(now),
        }
    }

    fn error(&self) -> f64 {
        self.target_temperature.get::<degree_celsius>()
            - self.current_temperature.get::<degree_celsius>()
    }

    fn demand(&self, error: f64) -> Demand {
        // While regulating, the probe swings around the target with every heater pulse,
        // so only an average above target may end it. Otherwise the fan would fight the
        // heater.
        if self.heater.is_regulating() {
            let limit = -self.cooling_tolerance.get::<degree_celsius>();
            let too_warm = error < limit
                && self
                    .heater
                    .window_error()
                    .is_some_and(|average| average < limit);
            return if too_warm { Demand::Cool } else { Demand::Heat };
        }

        if error > self.heating_tolerance.get::<degree_celsius>() {
            Demand::Heat
        } else if error < -self.cooling_tolerance.get::<degree_celsius>() {
            Demand::Cool
        } else {
            Demand::Hold
        }
    }

    /// Lower bound, independent of demand or permissions. The upper one is part of
    /// [`Self::may_heat`].
    fn enforce_hard_limits(&mut self, now: Instant) {
        if self.current_temperature < self.config.min_temperature && self.cooling.is_on() {
            self.cooling.force_off(now);
        }
    }

    /// Flow is present right now — enough to carry heat away from the fan side.
    fn cooling_interlock_ok(&self) -> bool {
        self.pump.has_thermal_flow(&self.config) && self.pump.is_delivering()
    }

    /// Permission, a temperature below the hard limit, plus flow that is present *and*
    /// has been steady long enough to trust the element to it. The single gate on
    /// energizing the heater.
    fn may_heat(&self, now: Instant) -> bool {
        self.heating_allowed
            && self.current_temperature <= self.config.max_temperature
            && self.cooling_interlock_ok()
            && self.pump.flow_is_settled(now, &self.config)
    }

    fn run_heating(&mut self, error: f64, now: Instant, dt: f64) {
        self.cooling.request_off(now, &self.config);

        // The interlock already forced the element off for this cycle if it was unsafe.
        if self.may_heat(now) {
            let holding_duty = self.config.holding_duty(self.target_temperature);
            self.heater
                .drive(error, holding_duty, now, dt, &self.config);
        }
    }

    fn run_cooling(&mut self, now: Instant) {
        self.heater.settle(now, &self.config);

        if self.cooling.is_allowed() && self.cooling_interlock_ok() {
            let temp_offset = self.current_temperature.get::<degree_celsius>()
                - self.target_temperature.get::<degree_celsius>();
            self.cooling.drive(temp_offset, now, &self.config);
        } else {
            self.cooling.request_off(now, &self.config);
        }
    }

    fn run_deadband(&mut self, now: Instant) {
        self.heater.settle(now, &self.config);
        self.cooling.request_off(now, &self.config);
    }

    fn reset_control(&mut self, reason: ControlResetReason) {
        self.heater.reset_control();
        self.notices.push(ControllerNotice::ControlReset(reason));
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::rc::Rc;
    use std::time::Duration;
    use std::time::Instant;

    use qitech_lib::ethercat_hal::DeviceError;
    use qitech_lib::ethercat_hal::io::analog_input::AnalogInputDevice;
    use qitech_lib::ethercat_hal::io::analog_input::AnalogInputInput;
    use qitech_lib::ethercat_hal::io::analog_input::physical::AnalogInputRange;
    use qitech_lib::ethercat_hal::io::analog_output::AnalogOutputDevice;
    use qitech_lib::ethercat_hal::io::analog_output::AnalogOutputOutput;
    use qitech_lib::ethercat_hal::io::digital_output::DigitalOutputDevice;
    use qitech_lib::units::AngularVelocity;
    use qitech_lib::units::ElectricCurrent;
    use qitech_lib::units::ThermodynamicTemperature;
    use qitech_lib::units::angular_velocity::revolution_per_minute;
    use qitech_lib::units::electric_current::milliampere;
    use qitech_lib::units::thermodynamic_temperature::degree_celsius;

    use super::Controller;
    use super::ControllerConfig;
    use super::ControllerHardware;
    use super::PidGains;
    use crate::machines::aquapath::Aquapath;

    const PUMP: usize = 0;
    const HEATER: usize = 1;
    const COOLING: usize = 2;
    const FLOW: usize = 0;
    const TEMPERATURE: usize = 1;

    const DT: f64 = 0.1;
    const AMBIENT: f64 = 20.5;

    #[derive(Default)]
    struct Relays([bool; 3]);

    impl DigitalOutputDevice for Relays {
        fn set_output(&mut self, port: usize, value: bool) {
            self.0[port] = value;
        }
        fn get_port_count(&self) -> usize {
            self.0.len()
        }
    }

    struct Fan;

    impl AnalogOutputDevice for Fan {
        fn set_output(&mut self, _port: usize, _value: AnalogOutputOutput) {}
        fn get_port_count(&self) -> usize {
            1
        }
    }

    /// AS006 probe, holding the flow in l/min and the temperature in °C.
    struct Probe([f64; 2]);

    impl AnalogInputDevice for Probe {
        fn get_input(&self, port: usize) -> Result<AnalogInputInput, DeviceError> {
            let normalized = match port {
                FLOW => self.0[FLOW] / 0.938 / 16.0,
                _ => (self.0[TEMPERATURE] + 25.0) / 150.0,
            };
            Ok(AnalogInputInput {
                normalized: normalized as f32,
                wiring_error: false,
            })
        }
        fn analog_input_range(&self) -> AnalogInputRange {
            AnalogInputRange::Current {
                min: ElectricCurrent::new::<milliampere>(4.0),
                max: ElectricCurrent::new::<milliampere>(20.0),
                min_raw: 0,
                max_raw: i16::MAX,
            }
        }
        fn get_port_count(&self) -> usize {
            2
        }
    }

    /// Water loop with the probe right behind the heater: tank -> pump -> heater ->
    /// probe -> reservoir -> tank. Volume and losses were fitted to a heat-up of a real
    /// Aquapath.
    struct Plant {
        controller: Controller,
        relays: Rc<RefCell<Relays>>,
        probe: Rc<RefCell<Probe>>,
        now: Instant,
        tank: f64,
        heat: f64,
        flow: f64,
        /// Heater output in W and how far it lifts the outlet above the tank in °C.
        power: f64,
        outlet_rise: f64,
        heater_lag: f64,
    }

    #[derive(Default)]
    struct Stats {
        mean: f64,
        max: f64,
        tank_max: f64,
        switches: usize,
        shortest_dwell: f64,
        cooled: bool,
    }

    impl Plant {
        fn new(tank: f64, target: f64, power: f64, outlet_rise: f64, heater_lag: f64) -> Self {
            let relays = Rc::new(RefCell::new(Relays::default()));
            let probe = Rc::new(RefCell::new(Probe([0.0, tank])));
            let mut controller = Controller::new(
                ControllerHardware {
                    relays: relays.clone(),
                    fan: Rc::new(RefCell::new(Fan)),
                    sensor: probe.clone(),
                    pump_relay_port: PUMP,
                    heating_relay_port: Some(HEATER),
                    cooling_relay_port: COOLING,
                    fan_port: 0,
                    flow_sensor_port: FLOW,
                    temperature_sensor_port: TEMPERATURE,
                },
                ControllerConfig {
                    heating_element_power: power,
                    ..ControllerConfig::default()
                },
                PidGains {
                    kp: Aquapath::<true>::DEFAULT_PID_KP,
                    ki: Aquapath::<true>::DEFAULT_PID_KI,
                    kd: Aquapath::<true>::DEFAULT_PID_KD,
                },
                ThermodynamicTemperature::new::<degree_celsius>(target),
                AngularVelocity::new::<revolution_per_minute>(100.0),
            );
            controller.allow_cooling();
            controller.allow_heating();
            controller.allow_pump();
            controller.set_should_pump(true);
            Self {
                controller,
                relays,
                probe,
                now: Instant::now(),
                tank,
                heat: 0.0,
                flow: 1.4,
                power,
                outlet_rise,
                heater_lag,
            }
        }

        fn heater_on(&self) -> bool {
            self.relays.borrow().0[HEATER]
        }

        fn step(&mut self) {
            let on = if self.heater_on() { 1.0 } else { 0.0 };
            self.heat += (on - self.heat) * DT / self.heater_lag;
            let losses = 16.1 * (self.tank - AMBIENT);
            self.tank += (self.heat * self.power - losses) * DT / (15.7 * 4186.0);
            self.now += Duration::from_secs_f64(DT);
            self.probe.borrow_mut().0 = [self.flow, self.outlet()];
            self.controller.update(self.now);
        }

        fn outlet(&self) -> f64 {
            self.tank + self.heat * self.outlet_rise
        }

        fn run(&mut self, minutes: f64) -> Stats {
            let steps = (minutes * 60.0 / DT) as usize;
            let mut stats = Stats {
                shortest_dwell: f64::INFINITY,
                max: f64::NEG_INFINITY,
                tank_max: f64::NEG_INFINITY,
                ..Stats::default()
            };
            let mut last_switch = None;
            for step in 0..steps {
                let before = self.heater_on();
                self.step();
                if before != self.heater_on() {
                    stats.switches += 1;
                    if let Some(last) = last_switch.replace(step) {
                        let dwell = (step - last) as f64 * DT;
                        stats.shortest_dwell = stats.shortest_dwell.min(dwell);
                    }
                }
                stats.mean += self.outlet() / steps as f64;
                stats.max = stats.max.max(self.outlet());
                stats.tank_max = stats.tank_max.max(self.tank);
                stats.cooled |= self.relays.borrow().0[COOLING];
            }
            stats
        }
    }

    /// Full power in W, outlet rise in °C and heater lag in s: as measured on a real
    /// Aquapath, with a 50 % larger and faster rise, and with a stronger heater.
    const PLANTS: [(f64, f64, f64); 3] =
        [(700.0, 3.0, 35.0), (700.0, 4.5, 20.0), (1100.0, 4.7, 35.0)];

    #[test]
    fn holds_the_target_on_average_with_few_relay_switches() {
        for (power, rise, lag) in PLANTS {
            for target in [40.0, 60.0, 80.0] {
                if target == 80.0 && power < 1000.0 {
                    continue; // out of reach against the losses
                }
                let mut plant = Plant::new(target - 15.0, target, power, rise, lag);
                let warmup = plant.run(180.0);
                let steady = plant.run(60.0);
                let case = format!("{power} W, rise {rise}, target {target}");

                assert!(
                    (steady.mean - target).abs() < 0.2,
                    "{case}: {}",
                    steady.mean
                );
                assert!(steady.switches <= 120, "{case}: {}", steady.switches);
                assert!(steady.shortest_dwell > 9.0, "{case}");
                assert!(
                    warmup.tank_max < target + 1.0,
                    "{case}: {}",
                    warmup.tank_max
                );
                assert!(
                    !warmup.cooled && !steady.cooled,
                    "{case}: fan fought the heater"
                );
            }
        }
    }

    #[test]
    fn does_not_sag_when_heating_starts_close_to_the_target() {
        for target in [40.0, 50.0, 55.0] {
            let mut plant = Plant::new(target - 1.0, target, 700.0, 3.0, 35.0);
            plant.run(5.0);
            for _ in 0..30 {
                let mean = plant.run(4.0).mean;
                assert!((mean - target).abs() < 2.5, "target {target}: {mean}");
            }
            let steady = plant.run(60.0).mean;
            assert!((steady - target).abs() < 0.3, "target {target}: {steady}");
        }
    }

    #[test]
    fn heats_continuously_far_below_target() {
        let mut plant = Plant::new(25.0, 80.0, 700.0, 3.0, 35.0);
        plant.run(1.0);
        assert!(plant.heater_on());
        assert_eq!(plant.run(60.0).switches, 0);
    }

    #[test]
    fn flow_loss_cuts_the_heater_at_once() {
        let mut plant = Plant::new(25.0, 60.0, 700.0, 3.0, 35.0);
        plant.run(5.0);
        assert!(plant.heater_on());

        plant.flow = 0.0;
        plant.step();
        assert!(!plant.heater_on());

        plant.flow = 1.4;
        plant.run(0.1);
        assert!(!plant.heater_on(), "flow has not settled yet");
        plant.run(0.5);
        assert!(plant.heater_on());
    }

    #[test]
    fn hard_limit_cuts_the_heater_and_keeps_it_off() {
        let mut plant = Plant::new(55.0, 80.0, 700.0, 3.0, 35.0);
        plant.run(2.0);
        assert!(plant.heater_on());

        plant.tank = 86.0;
        plant.step();
        assert!(!plant.heater_on());
        assert_eq!(plant.run(1.0).switches, 0);
    }

    #[test]
    fn lowering_the_target_starts_cooling() {
        let mut plant = Plant::new(50.0, 60.0, 700.0, 3.0, 35.0);
        plant.run(5.0);
        plant
            .controller
            .set_target_temperature(ThermodynamicTemperature::new::<degree_celsius>(30.0));
        assert!(plant.run(0.5).cooled);
        assert!(!plant.heater_on());
    }
}
