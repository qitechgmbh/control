use std::time::Duration;
use std::time::Instant;

use qitech_control_core::controllers::pid::PidController;

use super::config::ControllerConfig;
use super::config::PidGains;
use super::io::DwellRelay;
use super::timing::Timer;

/// In °C. Keeps the integral from building up while the water is still far from target.
const INTEGRAL_ERROR_LIMIT: f64 = 1.0;

/// One heating cycle: a single pulse, and the error averaged over the whole cycle.
struct Window {
    start: Instant,
    on_time: Duration,
    error_sum: f64,
    sampled_secs: f64,
}

/// Owns the heating element: its relay, the PID driving it, and the heating cycle the
/// duty is sliced out of.
///
/// The temperature probe sits directly behind the heater, so it jumps by a few degrees
/// whenever the relay switches. The PID therefore runs once per cycle on the average
/// error of the previous one, in which that swing cancels out.
///
/// A loop without a heating element (the cool-only left side of an Aquapath V2) has no
/// relay: nothing is ever switched and no energy is booked.
pub struct HeaterController {
    relay: Option<DwellRelay>,
    pid: PidController,
    /// `None` while the heater is not regulating.
    window: Option<Window>,
    /// Average error of the last completed cycle.
    window_error: Option<f64>,
    /// On-time in s the last pulse owes the next one, because it was rounded.
    owed_on_time: f64,
    last_active: Timer,
    total_energy: f64,
}

impl HeaterController {
    pub fn new(relay: Option<DwellRelay>, gains: PidGains) -> Self {
        Self {
            relay,
            pid: PidController::new(gains.kp, gains.ki, gains.kd)
                .with_integral_error_limit(INTEGRAL_ERROR_LIMIT),
            window: None,
            window_error: None,
            owed_on_time: 0.0,
            last_active: Timer::default(),
            total_energy: 0.0,
        }
    }

    pub fn is_installed(&self) -> bool {
        self.relay.is_some()
    }

    pub fn is_on(&self) -> bool {
        self.relay.as_ref().is_some_and(DwellRelay::is_on)
    }

    pub fn power(&self, config: &ControllerConfig) -> f64 {
        if self.is_on() {
            config.heating_element_power
        } else {
            0.0
        }
    }

    pub fn total_energy(&self) -> f64 {
        self.total_energy
    }

    pub fn kp(&self) -> f64 {
        self.pid.get_kp()
    }

    pub fn ki(&self) -> f64 {
        self.pid.get_ki()
    }

    pub fn kd(&self) -> f64 {
        self.pid.get_kd()
    }

    pub fn configure_pid(&mut self, ki: f64, kp: f64, kd: f64) {
        self.pid.configure(ki, kp, kd);
    }

    /// Drops PID memory and the running cycle. Every change that invalidates the
    /// accumulated control history goes through here.
    pub fn reset_control(&mut self) {
        self.pid.reset();
        self.end_window();
    }

    /// The heater is holding the target, including the pauses between two pulses.
    pub fn is_regulating(&self) -> bool {
        self.window.is_some()
    }

    /// Average error over the last completed cycle, `None` until one has completed.
    pub fn window_error(&self) -> Option<f64> {
        self.window_error
    }

    fn end_window(&mut self) {
        self.window = None;
        self.window_error = None;
        self.owed_on_time = 0.0;
    }

    /// Heat was delivered recently enough that the loop still holds residual heat.
    pub fn was_recently_active(&self, now: Instant, config: &ControllerConfig) -> bool {
        self.is_on()
            || self
                .last_active
                .started_within(now, config.thermal_flow_settle_duration)
    }

    /// Regulates towards the target and books the energy.
    ///
    /// `holding_duty` is the estimated duty that holds the target. The PID only corrects
    /// it, so the loop does not sag while the integral builds up from zero.
    pub fn drive(
        &mut self,
        error: f64,
        holding_duty: f64,
        now: Instant,
        dt: f64,
        config: &ControllerConfig,
    ) {
        let period = config.heating_pwm_period;

        if let Some(window) = &mut self.window {
            window.error_sum += error * dt;
            window.sampled_secs += dt;
        } else if !self.last_active.started_within(now, period) {
            // Resuming after a short interruption keeps the integral. After a long one
            // it is stale, and the PID would integrate over the whole gap.
            self.pid.reset();
        }

        let running = self
            .window
            .as_ref()
            .is_some_and(|window| now.duration_since(window.start) < period);
        if !running {
            self.start_window(error, holding_duty, now, config);
        }

        let on = self
            .window
            .as_ref()
            .is_some_and(|window| now.duration_since(window.start) < window.on_time);
        self.request(on, now, config);

        if self.is_on() {
            self.last_active.restart(now);
            self.total_energy += self.power(config) * dt / 3600.0;
        }
    }

    /// Closes the finished cycle, if any, and decides the next pulse.
    fn start_window(
        &mut self,
        error: f64,
        holding_duty: f64,
        now: Instant,
        config: &ControllerConfig,
    ) {
        self.window_error = self
            .window
            .as_ref()
            .filter(|window| window.sampled_secs > 0.0)
            .map(|window| window.error_sum / window.sampled_secs);

        let correction = self.pid.update_with_antiwindup(
            self.window_error.unwrap_or(error),
            now,
            -holding_duty,
            1.0 - holding_duty,
        );
        let duty = holding_duty + correction;
        let duty = if duty.is_finite() { duty } else { 0.0 };

        let wanted = config.heating_pwm_period.as_secs_f64() * duty + self.owed_on_time;
        let on_time = pulse_length(wanted, config);
        self.owed_on_time = wanted - on_time.as_secs_f64();

        self.window = Some(Window {
            start: now,
            on_time,
            error_sum: 0.0,
            sampled_secs: 0.0,
        });
    }

    /// Normal, dwell-limited switching for ordinary demand changes.
    fn request(&mut self, on: bool, now: Instant, config: &ControllerConfig) {
        if let Some(relay) = &mut self.relay {
            let dwell = config.heating_min_switch_time;
            relay.request(on, now, dwell, dwell);
        }
    }

    /// Cuts the element immediately, ignoring the dwell, and drops the running cycle.
    ///
    /// Used whenever the flow interlock or a hard limit says heating must stop: the
    /// element may never stay energized past the cycle in which flow is lost, so this
    /// path cannot be subject to `heating_min_switch_time` the way duty cycling is.
    pub fn force_off(&mut self, now: Instant) {
        if let Some(relay) = &mut self.relay {
            relay.force_off(now);
        }
        self.end_window();
    }

    /// No heat wanted: park the element and end the running cycle.
    pub fn settle(&mut self, now: Instant, config: &ControllerConfig) {
        self.request(false, now, config);
        self.end_window();
    }
}

/// Rounds a wanted on-time in s to a pulse that respects the shortest pulse and pause.
fn pulse_length(wanted: f64, config: &ControllerConfig) -> Duration {
    let period = config.heating_pwm_period.as_secs_f64();
    let min = config.heating_min_switch_time.as_secs_f64();

    let pulse = if wanted < min / 2.0 {
        0.0
    } else if wanted > period - min / 2.0 {
        period
    } else {
        wanted.clamp(min, period - min)
    };
    Duration::from_secs_f64(pulse)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;
    use std::time::Instant;

    use super::ControllerConfig;
    use super::HeaterController;
    use super::PidGains;

    #[test]
    fn heater_without_relay_never_turns_on() {
        let config = ControllerConfig::default();
        let start = Instant::now();
        let gains = PidGains {
            kp: 0.08,
            ki: 0.00005,
            kd: 0.0,
        };
        let mut heater = HeaterController::new(None, gains);

        // Far below target: an installed heater would switch on at full power here.
        let now = start + Duration::from_secs(60);
        heater.drive(50.0, 0.5, now, 1.0, &config);

        assert!(!heater.is_installed());
        assert!(!heater.is_on());
        assert_eq!(heater.power(&config), 0.0);
        assert_eq!(heater.total_energy(), 0.0);
    }
}
