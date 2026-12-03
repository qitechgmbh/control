use std::cell::RefCell;
use std::env;
use std::rc::Rc;
use std::time::Duration;
use std::time::Instant;

use qitech_lib::ethercat_hal::io::stepper_velocity_el70x1::StepperVelocityEL70x1Device;
use qitech_lib::ethercat_hal::io::stepper_velocity_el70x1::StepperVelocityEL70x1Input;

const MAX_TRACKED_ATTEMPTS: usize = 8;

/// Configuration for automatic rising-edge re-enabling of Beckhoff `EL70xx` stepper axes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AxisRecoveryConfig {
    pub enabled: bool,
    pub max_attempts: usize,
    pub window: Duration,
    pub debounce: Duration,
    pub pulse_low: Duration,
    pub max_continuous_error: Duration,
    pub re_enable_confirm_timeout: Duration,
    pub max_bus_recovery_wait: Duration,
}

impl Default for AxisRecoveryConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            max_attempts: 5,
            window: Duration::from_secs(60),
            debounce: Duration::from_millis(20),
            pulse_low: Duration::from_millis(120),
            max_continuous_error: Duration::from_secs(4),
            re_enable_confirm_timeout: Duration::from_millis(500),
            max_bus_recovery_wait: Duration::from_secs(6),
        }
    }
}

impl AxisRecoveryConfig {
    /// Reads `WINDER_AUTO_REENABLE_ENABLED` (default `true`).
    pub fn from_env() -> Self {
        let enabled = crate::parse_env_bool(
            env::var("WINDER_AUTO_REENABLE_ENABLED").ok().as_deref(),
            true,
        );
        Self {
            enabled,
            ..Self::default()
        }
    }
}

/// Subset of drive status inputs required for rising-edge recovery decisions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AxisRecoveryInput {
    pub ready_to_enable: bool,
    pub ready: bool,
    pub error: bool,
    pub bus_operational: bool,
}

impl From<&StepperVelocityEL70x1Input> for AxisRecoveryInput {
    fn from(input: &StepperVelocityEL70x1Input) -> Self {
        Self {
            ready_to_enable: input.ready_to_enable,
            ready: input.ready,
            error: input.error,
            bus_operational: true,
        }
    }
}

/// Action emitted by [`AxisEnableRecovery::update`] for the owning axis.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AxisRecoveryAction {
    None,
    SetEnabled(bool),
    TripToStandby { reason: &'static str },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RecoveryPhase {
    Idle,
    WaitingBusOp { since: Instant },
    Debouncing { since: Instant },
    PulsingLow { since: Instant },
    WaitingReady { since: Instant },
}

/// Outcome returned by [`poll_axis_enable_recovery`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct AxisPollOutcome {
    pub trip_reason: Option<&'static str>,
    pub re_enabled: bool,
}

/// Bounded rising-edge (`0 -> 1`) re-enable controller with rolling-window circuit breaker.
#[derive(Debug, Clone)]
pub struct AxisEnableRecovery {
    config: AxisRecoveryConfig,
    ever_ready: bool,
    error_since: Option<Instant>,
    unready_since: Option<Instant>,
    last_recovered_downtime: Option<Duration>,
    phase: RecoveryPhase,
    attempts: [Option<Instant>; MAX_TRACKED_ATTEMPTS],
    attempt_cursor: usize,
}

impl AxisEnableRecovery {
    pub fn new(config: AxisRecoveryConfig) -> Self {
        Self {
            config,
            ever_ready: false,
            error_since: None,
            unready_since: None,
            last_recovered_downtime: None,
            phase: RecoveryPhase::Idle,
            attempts: [None; MAX_TRACKED_ATTEMPTS],
            attempt_cursor: 0,
        }
    }

    pub fn from_env() -> Self {
        Self::new(AxisRecoveryConfig::from_env())
    }

    /// Disarms recovery when the axis intentionally enters `Standby`.
    pub fn on_disabled(&mut self) {
        self.ever_ready = false;
        self.error_since = None;
        self.unready_since = None;
        self.last_recovered_downtime = None;
        self.phase = RecoveryPhase::Idle;
    }

    /// Returns the outage duration recorded when the axis transitioned back to `ready && !error`.
    pub fn take_recovered_downtime(&mut self) -> Option<Duration> {
        self.last_recovered_downtime.take()
    }

    /// Evaluates drive status and returns the next control action.
    pub fn update(
        &mut self,
        wanted_enabled: bool,
        input: AxisRecoveryInput,
        now: Instant,
    ) -> AxisRecoveryAction {
        if !wanted_enabled {
            self.on_disabled();
            return AxisRecoveryAction::None;
        }

        if self.ever_ready && !input.bus_operational {
            self.unready_since.get_or_insert(now);
            self.error_since = None;
            if !self.config.enabled {
                self.phase = RecoveryPhase::Idle;
                return AxisRecoveryAction::TripToStandby {
                    reason: "stepper left OP (auto re-enable disabled)",
                };
            }
            return match self.phase {
                RecoveryPhase::WaitingBusOp { since } => {
                    if now.saturating_duration_since(since) >= self.config.max_bus_recovery_wait {
                        self.phase = RecoveryPhase::Idle;
                        AxisRecoveryAction::TripToStandby {
                            reason: "stepper subdevice stayed out of OP beyond 6s",
                        }
                    } else {
                        AxisRecoveryAction::None
                    }
                }
                _ => {
                    self.phase = RecoveryPhase::WaitingBusOp { since: now };
                    AxisRecoveryAction::SetEnabled(false)
                }
            };
        }

        if input.error {
            let since = *self.error_since.get_or_insert(now);
            if now.saturating_duration_since(since) > self.config.max_continuous_error {
                self.phase = RecoveryPhase::Idle;
                return AxisRecoveryAction::TripToStandby {
                    reason: "stepper error persisted beyond 4s",
                };
            }
        } else {
            self.error_since = None;
        }

        if input.bus_operational && input.ready && !input.error {
            if let Some(since) = self.unready_since.take() {
                self.last_recovered_downtime = Some(now.saturating_duration_since(since));
            }
            self.ever_ready = true;
            self.phase = RecoveryPhase::Idle;
            return AxisRecoveryAction::None;
        }

        if !self.ever_ready {
            return AxisRecoveryAction::None;
        }

        self.unready_since.get_or_insert(now);

        if !self.config.enabled {
            return AxisRecoveryAction::TripToStandby {
                reason: "stepper lost ready state (auto re-enable disabled)",
            };
        }

        self.advance_phase(input, now)
    }

    /// Returns the number of recovery attempts recorded within `config.window` up to `now`.
    pub fn attempts_in_window(&self, now: Instant) -> usize {
        self.attempts
            .iter()
            .flatten()
            .filter(|ts| now.saturating_duration_since(**ts) < self.config.window)
            .count()
    }

    fn advance_phase(&mut self, input: AxisRecoveryInput, now: Instant) -> AxisRecoveryAction {
        match self.phase {
            RecoveryPhase::Idle => {
                if !input.error && input.ready_to_enable {
                    self.phase = RecoveryPhase::Debouncing { since: now };
                }
                AxisRecoveryAction::None
            }
            RecoveryPhase::WaitingBusOp { .. } => {
                self.prune_expired_attempts(now);
                if self.attempts_in_window(now) >= self.config.max_attempts {
                    self.phase = RecoveryPhase::Idle;
                    return AxisRecoveryAction::TripToStandby {
                        reason: "stepper re-enable circuit breaker tripped",
                    };
                }
                self.record_attempt(now);
                self.phase = RecoveryPhase::PulsingLow { since: now };
                AxisRecoveryAction::None
            }
            RecoveryPhase::Debouncing { since } => {
                if input.error || !input.ready_to_enable {
                    self.phase = RecoveryPhase::Idle;
                    return AxisRecoveryAction::None;
                }
                if now.saturating_duration_since(since) < self.config.debounce {
                    return AxisRecoveryAction::None;
                }
                self.prune_expired_attempts(now);
                if self.attempts_in_window(now) >= self.config.max_attempts {
                    self.phase = RecoveryPhase::Idle;
                    return AxisRecoveryAction::TripToStandby {
                        reason: "stepper re-enable circuit breaker tripped",
                    };
                }
                self.record_attempt(now);
                self.phase = RecoveryPhase::PulsingLow { since: now };
                AxisRecoveryAction::SetEnabled(false)
            }
            RecoveryPhase::PulsingLow { since } => {
                if now.saturating_duration_since(since) < self.config.pulse_low {
                    return AxisRecoveryAction::None;
                }
                self.phase = RecoveryPhase::WaitingReady { since: now };
                AxisRecoveryAction::SetEnabled(true)
            }
            RecoveryPhase::WaitingReady { since } => {
                if now.saturating_duration_since(since) < self.config.re_enable_confirm_timeout {
                    return AxisRecoveryAction::None;
                }
                self.prune_expired_attempts(now);
                if self.attempts_in_window(now) >= self.config.max_attempts {
                    self.phase = RecoveryPhase::Idle;
                    return AxisRecoveryAction::TripToStandby {
                        reason: "stepper failed to become ready after re-enable",
                    };
                }
                self.phase = RecoveryPhase::Idle;
                AxisRecoveryAction::None
            }
        }
    }

    fn prune_expired_attempts(&mut self, now: Instant) {
        for slot in &mut self.attempts {
            if let Some(ts) = *slot
                && now.saturating_duration_since(ts) >= self.config.window
            {
                *slot = None;
            }
        }
    }

    fn record_attempt(&mut self, now: Instant) {
        self.attempts[self.attempt_cursor] = Some(now);
        self.attempt_cursor = (self.attempt_cursor + 1) % MAX_TRACKED_ATTEMPTS;
    }
}

/// Polls an axis's `StepperVelocityEL70x1Device` input and applies rising-edge re-enable recovery.
pub fn poll_axis_enable_recovery(
    recovery: &mut AxisEnableRecovery,
    device: &Rc<RefCell<dyn StepperVelocityEL70x1Device>>,
    port: usize,
    axis: &'static str,
    wanted_enabled: bool,
    now: Instant,
) -> AxisPollOutcome {
    let (input, bus_operational) = {
        let dev = device.borrow();
        let Ok(input) = dev.get_input(port) else {
            return AxisPollOutcome::default();
        };
        (input, dev.is_bus_operational())
    };
    let mut recovery_input: AxisRecoveryInput = (&input).into();
    recovery_input.bus_operational = bus_operational;
    let action = recovery.update(wanted_enabled, recovery_input, now);
    if let Some(downtime) = recovery.take_recovered_downtime() {
        tracing::info!(
            axis,
            port,
            downtime_ms = downtime.as_millis() as u64,
            attempts_in_window = recovery.attempts_in_window(now),
            "Beckhoff EL70xx axis ready restored"
        );
    }

    match action {
        AxisRecoveryAction::None => AxisPollOutcome::default(),
        AxisRecoveryAction::SetEnabled(enabled) => {
            device.borrow_mut().set_enabled(port, enabled);
            let attempts_in_window = recovery.attempts_in_window(now);
            if enabled {
                tracing::info!(
                    axis,
                    port,
                    attempts_in_window,
                    ready_to_enable = recovery_input.ready_to_enable,
                    "Re-enabling Beckhoff EL70xx axis via rising edge"
                );
            } else {
                tracing::warn!(
                    axis,
                    port,
                    attempts_in_window,
                    ready_to_enable = recovery_input.ready_to_enable,
                    ready = recovery_input.ready,
                    error = recovery_input.error,
                    "Pulsing Beckhoff EL70xx enable low before rising-edge recovery"
                );
            }
            AxisPollOutcome {
                trip_reason: None,
                re_enabled: enabled,
            }
        }
        AxisRecoveryAction::TripToStandby { reason } => AxisPollOutcome {
            trip_reason: Some(reason),
            re_enabled: false,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ready_input() -> AxisRecoveryInput {
        AxisRecoveryInput {
            ready_to_enable: true,
            ready: true,
            error: false,
            bus_operational: true,
        }
    }

    fn recoverable_fault_input() -> AxisRecoveryInput {
        AxisRecoveryInput {
            ready_to_enable: true,
            ready: false,
            error: false,
            bus_operational: true,
        }
    }

    fn error_input() -> AxisRecoveryInput {
        AxisRecoveryInput {
            ready_to_enable: false,
            ready: false,
            error: true,
            bus_operational: true,
        }
    }

    fn bus_safeop_input() -> AxisRecoveryInput {
        AxisRecoveryInput {
            ready_to_enable: true,
            ready: false,
            error: false,
            bus_operational: false,
        }
    }

    #[test]
    fn ignores_not_ready_before_initial_ready() {
        let mut recovery = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();

        assert_eq!(
            recovery.update(true, recoverable_fault_input(), t0),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.update(
                true,
                recoverable_fault_input(),
                t0 + Duration::from_millis(50)
            ),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.attempts_in_window(t0 + Duration::from_millis(50)),
            0
        );
    }

    #[test]
    fn normal_ready_operation_produces_none() {
        let mut recovery = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();

        assert_eq!(
            recovery.update(true, ready_input(), t0),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.update(true, ready_input(), t0 + Duration::from_secs(10)),
            AxisRecoveryAction::None
        );
    }

    #[test]
    fn recoverable_fault_pulses_low_then_high_and_resets_when_ready() {
        let mut recovery = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();

        assert_eq!(
            recovery.update(true, ready_input(), t0),
            AxisRecoveryAction::None
        );

        // Fault starts -> starts 20 ms debounce
        let t1 = t0 + Duration::from_millis(10);
        assert_eq!(
            recovery.update(true, recoverable_fault_input(), t1),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.update(
                true,
                recoverable_fault_input(),
                t1 + Duration::from_millis(19)
            ),
            AxisRecoveryAction::None
        );

        // At 20 ms debounce -> emit SetEnabled(false)
        let t2 = t1 + Duration::from_millis(20);
        assert_eq!(
            recovery.update(true, recoverable_fault_input(), t2),
            AxisRecoveryAction::SetEnabled(false)
        );
        assert_eq!(
            recovery.update(
                true,
                recoverable_fault_input(),
                t2 + Duration::from_millis(119)
            ),
            AxisRecoveryAction::None
        );

        // At 120 ms low pulse -> emit SetEnabled(true) rising edge
        let t3 = t2 + Duration::from_millis(120);
        assert_eq!(
            recovery.update(true, recoverable_fault_input(), t3),
            AxisRecoveryAction::SetEnabled(true)
        );

        // Drive becomes ready -> cycle completes cleanly and records downtime
        assert_eq!(
            recovery.update(true, ready_input(), t3 + Duration::from_millis(5)),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.take_recovered_downtime(),
            Some(Duration::from_millis(145))
        );
        assert_eq!(recovery.take_recovered_downtime(), None);
        assert_eq!(
            recovery.attempts_in_window(t3 + Duration::from_millis(5)),
            1
        );
    }

    #[test]
    fn circuit_breaker_trips_after_max_attempts_and_recovers_after_window() {
        let cfg = AxisRecoveryConfig::default();
        assert_eq!(cfg.max_attempts, 5);
        let mut recovery = AxisEnableRecovery::new(cfg);
        let mut t = Instant::now();

        assert_eq!(
            recovery.update(true, ready_input(), t),
            AxisRecoveryAction::None
        );

        for attempt in 1..=cfg.max_attempts {
            t += Duration::from_millis(10);
            assert_eq!(
                recovery.update(true, recoverable_fault_input(), t),
                AxisRecoveryAction::None
            );
            t += Duration::from_millis(20);
            assert_eq!(
                recovery.update(true, recoverable_fault_input(), t),
                AxisRecoveryAction::SetEnabled(false)
            );
            t += Duration::from_millis(120);
            assert_eq!(
                recovery.update(true, recoverable_fault_input(), t),
                AxisRecoveryAction::SetEnabled(true)
            );
            t += Duration::from_millis(10);
            assert_eq!(
                recovery.update(true, ready_input(), t),
                AxisRecoveryAction::None
            );
            assert_eq!(recovery.attempts_in_window(t), attempt);
        }

        // Next drop within 60 s must trip to Standby without pulsing
        t += Duration::from_millis(10);
        assert_eq!(
            recovery.update(true, recoverable_fault_input(), t),
            AxisRecoveryAction::None
        );
        t += Duration::from_millis(20);
        assert!(matches!(
            recovery.update(true, recoverable_fault_input(), t),
            AxisRecoveryAction::TripToStandby { .. }
        ));

        // After 60 s window expires, budget resets cleanly
        t += Duration::from_secs(61);
        assert_eq!(recovery.attempts_in_window(t), 0);
        assert_eq!(
            recovery.update(true, recoverable_fault_input(), t),
            AxisRecoveryAction::None
        );
        t += Duration::from_millis(20);
        assert_eq!(
            recovery.update(true, recoverable_fault_input(), t),
            AxisRecoveryAction::SetEnabled(false)
        );
    }

    #[test]
    fn continuous_error_beyond_four_seconds_trips_to_standby() {
        let mut recovery = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();

        assert_eq!(
            recovery.update(true, ready_input(), t0),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.update(true, error_input(), t0 + Duration::from_millis(10)),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.update(true, error_input(), t0 + Duration::from_millis(3500)),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.update(true, error_input(), t0 + Duration::from_millis(4000)),
            AxisRecoveryAction::None
        );
        assert!(matches!(
            recovery.update(true, error_input(), t0 + Duration::from_millis(4011)),
            AxisRecoveryAction::TripToStandby {
                reason: "stepper error persisted beyond 4s"
            }
        ));
    }

    #[test]
    fn standby_cancels_in_progress_pulse_and_disarms_ever_ready() {
        let mut recovery = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();

        assert_eq!(
            recovery.update(true, ready_input(), t0),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.update(
                true,
                recoverable_fault_input(),
                t0 + Duration::from_millis(1)
            ),
            AxisRecoveryAction::None
        );
        // Enter PulsingLow
        assert_eq!(
            recovery.update(
                true,
                recoverable_fault_input(),
                t0 + Duration::from_millis(21)
            ),
            AxisRecoveryAction::SetEnabled(false)
        );

        // Operator switches to Standby mid-pulse
        assert_eq!(
            recovery.update(
                false,
                recoverable_fault_input(),
                t0 + Duration::from_millis(30)
            ),
            AxisRecoveryAction::None
        );

        // Re-enabling from Standby starts fresh (ever_ready was disarmed)
        assert_eq!(
            recovery.update(
                true,
                recoverable_fault_input(),
                t0 + Duration::from_millis(45)
            ),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.update(
                true,
                recoverable_fault_input(),
                t0 + Duration::from_millis(100)
            ),
            AxisRecoveryAction::None
        );
    }

    #[test]
    fn disabled_auto_reenable_trips_immediately_on_ready_loss() {
        let mut recovery = AxisEnableRecovery::new(AxisRecoveryConfig {
            enabled: false,
            ..AxisRecoveryConfig::default()
        });
        let t0 = Instant::now();

        assert_eq!(
            recovery.update(true, ready_input(), t0),
            AxisRecoveryAction::None
        );
        assert!(matches!(
            recovery.update(
                true,
                recoverable_fault_input(),
                t0 + Duration::from_millis(5)
            ),
            AxisRecoveryAction::TripToStandby { .. }
        ));
    }

    #[test]
    fn bus_safeop_holds_enable_low_without_burning_attempts_then_pulse_rises_in_op() {
        let mut recovery = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();

        assert_eq!(
            recovery.update(true, ready_input(), t0),
            AxisRecoveryAction::None
        );

        // Subdevice drops out of OP -> immediately holds enable = false
        let t_drop = t0 + Duration::from_millis(10);
        assert_eq!(
            recovery.update(true, bus_safeop_input(), t_drop),
            AxisRecoveryAction::SetEnabled(false)
        );

        // Wait 3s while SafeOp/OP recovery runs; must not consume attempts or pulse high prematurely
        let t_wait = t_drop + Duration::from_secs(3);
        assert_eq!(
            recovery.update(true, bus_safeop_input(), t_wait),
            AxisRecoveryAction::None
        );
        assert_eq!(recovery.attempts_in_window(t_wait), 0);

        // Subdevice returns to OP while still unready -> counts 1 attempt and enforces 120ms low hold
        let t_op = t_wait + Duration::from_millis(50);
        assert_eq!(
            recovery.update(true, recoverable_fault_input(), t_op),
            AxisRecoveryAction::None
        );
        assert_eq!(recovery.attempts_in_window(t_op), 1);

        assert_eq!(
            recovery.update(
                true,
                recoverable_fault_input(),
                t_op + Duration::from_millis(119)
            ),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.update(
                true,
                recoverable_fault_input(),
                t_op + Duration::from_millis(120)
            ),
            AxisRecoveryAction::SetEnabled(true)
        );

        assert_eq!(
            recovery.update(true, ready_input(), t_op + Duration::from_millis(140)),
            AxisRecoveryAction::None
        );
        assert_eq!(recovery.attempts_in_window(t_op + Duration::from_millis(140)), 1);
    }

    #[test]
    fn staying_out_of_op_beyond_max_bus_recovery_wait_trips_to_standby() {
        let mut recovery = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();

        assert_eq!(
            recovery.update(true, ready_input(), t0),
            AxisRecoveryAction::None
        );
        assert_eq!(
            recovery.update(true, bus_safeop_input(), t0 + Duration::from_millis(10)),
            AxisRecoveryAction::SetEnabled(false)
        );
        assert_eq!(
            recovery.update(true, bus_safeop_input(), t0 + Duration::from_millis(5999)),
            AxisRecoveryAction::None
        );
        assert!(matches!(
            recovery.update(true, bus_safeop_input(), t0 + Duration::from_millis(6010)),
            AxisRecoveryAction::TripToStandby {
                reason: "stepper subdevice stayed out of OP beyond 6s"
            }
        ));
    }
}
