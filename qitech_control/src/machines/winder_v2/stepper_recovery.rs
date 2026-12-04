use std::cell::RefCell;
use std::env;
use std::rc::Rc;
use std::time::Duration;
use std::time::Instant;

use qitech_lib::ethercat_hal::io::stepper_velocity_el70x1::StepperVelocityEL70x1Device;
use qitech_lib::ethercat_hal::io::stepper_velocity_el70x1::StepperVelocityEL70x1Input;

const MAX_TRACKED_ATTEMPTS: usize = 8;
const MAX_ATTEMPTS: usize = 5;
const ATTEMPT_WINDOW: Duration = Duration::from_secs(60);
const DEBOUNCE: Duration = Duration::from_millis(20);
const PULSE_LOW: Duration = Duration::from_millis(120);
const MAX_CONTINUOUS_ERROR: Duration = Duration::from_secs(4);
const RE_ENABLE_CONFIRM_TIMEOUT: Duration = Duration::from_millis(500);
// Covers qitech_lib's 50ms stable-cycle debounce + 5 x ~1.05s OP recovery attempts + margin.
const LIB_OP_RECOVERY_BUDGET: Duration = Duration::from_millis(6500);

/// Configuration for automatic rising-edge re-enabling of Beckhoff `EL70xx` stepper axes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AxisRecoveryConfig {
    pub enabled: bool,
    pub max_bus_recovery_wait: Duration,
}

impl Default for AxisRecoveryConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            max_bus_recovery_wait: Duration::from_millis(
                crate::DEFAULT_ETHERCAT_MAX_FAILURE_DURATION_MS,
            ) + LIB_OP_RECOVERY_BUDGET,
        }
    }
}

impl AxisRecoveryConfig {
    /// Reads `WINDER_AUTO_REENABLE_ENABLED` (default `true`) and couples
    /// `max_bus_recovery_wait` to `ETHERCAT_MAX_FAILURE_DURATION_MS + LIB_OP_RECOVERY_BUDGET`.
    pub fn from_env() -> Self {
        let enabled = crate::parse_env_bool(
            "WINDER_AUTO_REENABLE_ENABLED",
            env::var("WINDER_AUTO_REENABLE_ENABLED").ok().as_deref(),
            true,
        );
        let max_failure_ms = crate::parse_env_positive_u64(
            "ETHERCAT_MAX_FAILURE_DURATION_MS",
            env::var("ETHERCAT_MAX_FAILURE_DURATION_MS").ok().as_deref(),
            crate::DEFAULT_ETHERCAT_MAX_FAILURE_DURATION_MS,
        );
        Self {
            enabled,
            max_bus_recovery_wait: Duration::from_millis(max_failure_ms) + LIB_OP_RECOVERY_BUDGET,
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
    WaitingReadyToEnable { since: Instant },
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

        if !input.bus_operational {
            if !self.ever_ready {
                self.phase = RecoveryPhase::Idle;
                return AxisRecoveryAction::TripToStandby {
                    reason: "stepper subdevice is not in OP",
                };
            }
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
                            reason: "stepper subdevice stayed out of OP beyond bus recovery timeout",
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
            if now.saturating_duration_since(since) > MAX_CONTINUOUS_ERROR {
                self.phase = RecoveryPhase::Idle;
                return AxisRecoveryAction::TripToStandby {
                    reason: "stepper error persisted beyond continuous error timeout",
                };
            }
        } else {
            self.error_since = None;
        }

        // Only treat `ready && !error` as recovered when enable is already high
        // (`Idle`, `Debouncing`, `WaitingReady`). Never short-circuit `WaitingBusOp`,
        // `WaitingReadyToEnable`, or `PulsingLow` on a stale `ready` PDO without emitting `SetEnabled(true)`.
        if input.bus_operational
            && input.ready
            && !input.error
            && !matches!(
                self.phase,
                RecoveryPhase::WaitingBusOp { .. }
                    | RecoveryPhase::WaitingReadyToEnable { .. }
                    | RecoveryPhase::PulsingLow { .. }
            )
        {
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

    /// Returns the number of recovery attempts recorded within the rolling window up to `now`.
    pub fn attempts_in_window(&self, now: Instant) -> usize {
        self.attempts
            .iter()
            .flatten()
            .filter(|ts| now.saturating_duration_since(**ts) < ATTEMPT_WINDOW)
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
                if input.error || !input.ready_to_enable {
                    self.phase = RecoveryPhase::WaitingReadyToEnable { since: now };
                    return AxisRecoveryAction::None;
                }
                if !self.try_record_attempt(now) {
                    return AxisRecoveryAction::TripToStandby {
                        reason: "stepper re-enable circuit breaker tripped",
                    };
                }
                self.phase = RecoveryPhase::PulsingLow { since: now };
                AxisRecoveryAction::None
            }
            RecoveryPhase::WaitingReadyToEnable { since } => {
                if input.error || !input.ready_to_enable {
                    if now.saturating_duration_since(since) >= MAX_CONTINUOUS_ERROR {
                        self.phase = RecoveryPhase::Idle;
                        return AxisRecoveryAction::TripToStandby {
                            reason: "stepper not ready to enable after bus recovery",
                        };
                    }
                    return AxisRecoveryAction::None;
                }
                if !self.try_record_attempt(now) {
                    return AxisRecoveryAction::TripToStandby {
                        reason: "stepper re-enable circuit breaker tripped",
                    };
                }
                self.phase = RecoveryPhase::PulsingLow { since: now };
                AxisRecoveryAction::None
            }
            RecoveryPhase::Debouncing { since } => {
                if input.error || !input.ready_to_enable {
                    self.phase = RecoveryPhase::Idle;
                    return AxisRecoveryAction::None;
                }
                if now.saturating_duration_since(since) < DEBOUNCE {
                    return AxisRecoveryAction::None;
                }
                if !self.try_record_attempt(now) {
                    return AxisRecoveryAction::TripToStandby {
                        reason: "stepper re-enable circuit breaker tripped",
                    };
                }
                self.phase = RecoveryPhase::PulsingLow { since: now };
                AxisRecoveryAction::SetEnabled(false)
            }
            RecoveryPhase::PulsingLow { since } => {
                if now.saturating_duration_since(since) < PULSE_LOW {
                    return AxisRecoveryAction::None;
                }
                if input.error || !input.ready_to_enable {
                    if now.saturating_duration_since(since) >= self.config.max_bus_recovery_wait {
                        self.phase = RecoveryPhase::Idle;
                        return AxisRecoveryAction::TripToStandby {
                            reason: "stepper not ready to enable after low pulse",
                        };
                    }
                    return AxisRecoveryAction::None;
                }
                self.phase = RecoveryPhase::WaitingReady { since: now };
                AxisRecoveryAction::SetEnabled(true)
            }
            RecoveryPhase::WaitingReady { since } => {
                if now.saturating_duration_since(since) < RE_ENABLE_CONFIRM_TIMEOUT {
                    return AxisRecoveryAction::None;
                }
                self.prune_expired_attempts(now);
                if self.attempts_in_window(now) >= MAX_ATTEMPTS {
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

    fn try_record_attempt(&mut self, now: Instant) -> bool {
        self.prune_expired_attempts(now);
        if self.attempts_in_window(now) >= MAX_ATTEMPTS {
            self.phase = RecoveryPhase::Idle;
            return false;
        }
        self.attempts[self.attempt_cursor] = Some(now);
        self.attempt_cursor = (self.attempt_cursor + 1) % MAX_TRACKED_ATTEMPTS;
        true
    }

    fn prune_expired_attempts(&mut self, now: Instant) {
        for slot in &mut self.attempts {
            if let Some(ts) = *slot
                && now.saturating_duration_since(ts) >= ATTEMPT_WINDOW
            {
                *slot = None;
            }
        }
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
        (
            input,
            StepperVelocityEL70x1Device::is_bus_operational(&*dev),
        )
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

    fn inp(
        ready_to_enable: bool,
        ready: bool,
        error: bool,
        bus_operational: bool,
    ) -> AxisRecoveryInput {
        AxisRecoveryInput {
            ready_to_enable,
            ready,
            error,
            bus_operational,
        }
    }

    #[test]
    fn incident_a_debounced_rising_edge_recovery() {
        let mut r = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();
        assert_eq!(
            r.update(true, inp(true, true, false, true), t0),
            AxisRecoveryAction::None
        );

        // Ready drops while OP -> debounce 20ms -> pulse low 120ms -> SetEnabled(true)
        assert_eq!(
            r.update(
                true,
                inp(true, false, false, true),
                t0 + Duration::from_millis(5)
            ),
            AxisRecoveryAction::None
        );
        assert_eq!(
            r.update(
                true,
                inp(true, false, false, true),
                t0 + Duration::from_millis(25)
            ),
            AxisRecoveryAction::SetEnabled(false)
        );
        assert_eq!(
            r.update(
                true,
                inp(true, false, false, true),
                t0 + Duration::from_millis(144)
            ),
            AxisRecoveryAction::None
        );
        assert_eq!(
            r.update(
                true,
                inp(true, false, false, true),
                t0 + Duration::from_millis(145)
            ),
            AxisRecoveryAction::SetEnabled(true)
        );

        assert_eq!(
            r.update(
                true,
                inp(true, true, false, true),
                t0 + Duration::from_millis(160)
            ),
            AxisRecoveryAction::None
        );
        assert_eq!(
            r.take_recovered_downtime(),
            Some(Duration::from_millis(155))
        );
    }

    #[test]
    fn incident_b_and_stale_ready_race_always_emit_set_enabled_true() {
        let mut r = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();
        assert_eq!(
            r.update(true, inp(true, true, false, true), t0),
            AxisRecoveryAction::None
        );

        // Bus leaves OP -> emits SetEnabled(false) and enters WaitingBusOp
        assert_eq!(
            r.update(
                true,
                inp(true, true, false, false),
                t0 + Duration::from_millis(10)
            ),
            AxisRecoveryAction::SetEnabled(false)
        );

        // Bus returns to OP with STALE ready=true -> must NOT short-circuit to Idle!
        assert_eq!(
            r.update(
                true,
                inp(true, true, false, true),
                t0 + Duration::from_millis(200)
            ),
            AxisRecoveryAction::None
        );
        // Still in PulsingLow with stale ready=true -> must NOT short-circuit before PULSE_LOW
        assert_eq!(
            r.update(
                true,
                inp(true, true, false, true),
                t0 + Duration::from_millis(250)
            ),
            AxisRecoveryAction::None
        );
        // After PULSE_LOW -> MUST emit SetEnabled(true)
        assert_eq!(
            r.update(
                true,
                inp(true, true, false, true),
                t0 + Duration::from_millis(320)
            ),
            AxisRecoveryAction::SetEnabled(true)
        );
        // Now in WaitingReady -> ready=true completes recovery
        assert_eq!(
            r.update(
                true,
                inp(true, true, false, true),
                t0 + Duration::from_millis(330)
            ),
            AxisRecoveryAction::None
        );
        assert_eq!(
            r.take_recovered_downtime(),
            Some(Duration::from_millis(320))
        );
    }

    #[test]
    fn gates_set_enabled_true_on_ready_to_enable_and_no_error() {
        let mut r = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();
        assert_eq!(
            r.update(true, inp(true, true, false, true), t0),
            AxisRecoveryAction::None
        );

        // Leave OP
        assert_eq!(
            r.update(
                true,
                inp(false, false, false, false),
                t0 + Duration::from_millis(10)
            ),
            AxisRecoveryAction::SetEnabled(false)
        );
        // Bus returns OP, but !ready_to_enable -> stays in WaitingBusOp
        assert_eq!(
            r.update(
                true,
                inp(false, false, false, true),
                t0 + Duration::from_millis(100)
            ),
            AxisRecoveryAction::None
        );
        // Now ready_to_enable -> enters PulsingLow
        assert_eq!(
            r.update(
                true,
                inp(true, false, false, true),
                t0 + Duration::from_millis(150)
            ),
            AxisRecoveryAction::None
        );
        // At PULSE_LOW elapsed, drive has error -> must NOT emit SetEnabled(true)
        assert_eq!(
            r.update(
                true,
                inp(true, false, true, true),
                t0 + Duration::from_millis(300)
            ),
            AxisRecoveryAction::None
        );
        // Error clears but !ready_to_enable -> still must NOT emit SetEnabled(true)
        assert_eq!(
            r.update(
                true,
                inp(false, false, false, true),
                t0 + Duration::from_millis(350)
            ),
            AxisRecoveryAction::None
        );
        // Both !error and ready_to_enable -> emits SetEnabled(true)
        assert_eq!(
            r.update(
                true,
                inp(true, false, false, true),
                t0 + Duration::from_millis(360)
            ),
            AxisRecoveryAction::SetEnabled(true)
        );
    }

    #[test]
    fn trips_when_bus_stays_out_of_op_or_disabled() {
        let mut r = AxisEnableRecovery::new(AxisRecoveryConfig {
            enabled: true,
            max_bus_recovery_wait: Duration::from_secs(2),
        });
        let t0 = Instant::now();
        assert_eq!(
            r.update(true, inp(true, true, false, true), t0),
            AxisRecoveryAction::None
        );
        assert_eq!(
            r.update(
                true,
                inp(true, false, false, false),
                t0 + Duration::from_millis(10)
            ),
            AxisRecoveryAction::SetEnabled(false)
        );
        assert!(matches!(
            r.update(
                true,
                inp(true, false, false, false),
                t0 + Duration::from_millis(2010)
            ),
            AxisRecoveryAction::TripToStandby { .. }
        ));

        let mut disabled = AxisEnableRecovery::new(AxisRecoveryConfig {
            enabled: false,
            ..AxisRecoveryConfig::default()
        });
        assert_eq!(
            disabled.update(true, inp(true, true, false, true), t0),
            AxisRecoveryAction::None
        );
        assert!(matches!(
            disabled.update(
                true,
                inp(true, false, false, true),
                t0 + Duration::from_millis(10)
            ),
            AxisRecoveryAction::TripToStandby { .. }
        ));
    }

    #[test]
    fn bus_recovery_wait_covers_link_drop_plus_full_lib_op_budget_and_resets_on_second_drop() {
        let mut r = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();
        assert_eq!(
            r.update(true, inp(true, true, false, true), t0),
            AxisRecoveryAction::None
        );

        // 1.7s link drop + 5 lib OP attempts (~5.3s) = 7.0s total !bus_operational must NOT trip.
        assert_eq!(
            r.update(
                true,
                inp(false, false, false, false),
                t0 + Duration::from_millis(10)
            ),
            AxisRecoveryAction::SetEnabled(false)
        );
        assert_eq!(
            r.update(
                true,
                inp(false, false, false, false),
                t0 + Duration::from_millis(7010)
            ),
            AxisRecoveryAction::None
        );

        // Bus returns OP, but drive not yet ready_to_enable -> enters WaitingReadyToEnable.
        assert_eq!(
            r.update(
                true,
                inp(false, false, false, true),
                t0 + Duration::from_millis(7100)
            ),
            AxisRecoveryAction::None
        );

        // Second bus drop during WaitingReadyToEnable -> fresh WaitingBusOp { since } timer!
        assert_eq!(
            r.update(
                true,
                inp(false, false, false, false),
                t0 + Duration::from_millis(7200)
            ),
            AxisRecoveryAction::SetEnabled(false)
        );
        // 7s into the second drop (14.2s since first drop) must still be within fresh 11.5s budget.
        assert_eq!(
            r.update(
                true,
                inp(false, false, false, false),
                t0 + Duration::from_millis(14200)
            ),
            AxisRecoveryAction::None
        );
    }

    #[test]
    fn starting_active_while_subdevice_not_in_op_trips_immediately_even_before_ever_ready() {
        let mut r = AxisEnableRecovery::new(AxisRecoveryConfig::default());
        let t0 = Instant::now();

        // Standby while bus not OP -> no trip.
        assert_eq!(
            r.update(false, inp(false, false, false, false), t0),
            AxisRecoveryAction::None
        );
        // Activating axis while subdevice is still out of OP -> immediate TripToStandby.
        assert!(matches!(
            r.update(
                true,
                inp(false, false, false, false),
                t0 + Duration::from_millis(10)
            ),
            AxisRecoveryAction::TripToStandby { .. }
        ));
    }
}
