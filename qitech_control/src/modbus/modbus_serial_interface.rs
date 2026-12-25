use std::collections::HashMap;
use std::time::Duration;
use std::time::Instant;

use qitech_lib::ethercat_hal::io::serial_interface::SerialEncoding;
use qitech_lib::ethercat_hal::io::serial_interface::SerialInterfaceDevice;

use crate::modbus::ModbusFunctionCode;
use crate::modbus::ModbusRequest;
use crate::modbus::ModbusResponse;

/// How often a request whose transaction was not acknowledged is queued again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RetryPolicy {
    Never,
    Limited(u8),
    UntilAcknowledged,
}

impl RetryPolicy {
    const fn next_attempt(self) -> Option<Self> {
        match self {
            Self::Never | Self::Limited(0) => None,
            Self::Limited(remaining) => Some(Self::Limited(remaining - 1)),
            Self::UntilAcknowledged => Some(Self::UntilAcknowledged),
        }
    }
}

#[derive(Debug)]
struct InFlightRequest {
    id: u32,
    request: ModbusRequest,
    metadata: RequestMetaData,
}

impl InFlightRequest {
    fn is_acknowledged_by(&self, response: &ModbusResponse) -> bool {
        // A successful register write is answered with an echo of the request.
        response.function_code == self.request.function_code
            && (self.request.function_code != ModbusFunctionCode::PresetHoldingRegister
                || response.data == self.request.data)
    }
}

#[derive(Debug, Clone)]
struct RequestMetaData {
    priority: u32,
    ignored_times: u32,
    /// Extra slave processing delay in nanoseconds added on top of serial transfer time.
    extra_delay: Option<u64>,
    no_response_expected: bool,
    retry_policy: RetryPolicy,
}

#[derive(Debug)]
pub enum State {
    /// WaitingForResponse is set after sending a request through the serial_interface
    WaitingForResponse,
    /// After Sending a Request we need to wait atleast one ethercat cycle
    /// After one Cycle we check if el6021 status has transmit accepted toggled
    /// Then we can set state = ReadyToSend
    WaitingForRequestAccept,
    /// After Receiving a Response we need to wait atleast one ethercat cycle
    /// After one Cycle we check if el6021 status has received accepted toggled
    WaitingForReceiveAccept,
    /// ReadyToSend is set after receiving the response from the serial_interface
    ReadyToSend,
    /// Re-running EL6021 init handshake after a transaction stall to resync toggle bits
    Reinitializing,
    /// Initial State
    Uninitialized,
}

const TRANSACTION_STALL_TIMEOUT: Duration = Duration::from_millis(500);
const REINIT_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug)]
pub struct ModbusSerialInterface {
    baudrate: Option<u32>,
    encoding: Option<SerialEncoding>,
    response: Option<ModbusResponse>,
    state: State,
    last_message_size: usize,
    last_message_delay: u64,
    pub last_message_id: u32,
    no_response_expected: bool,
    request_map: HashMap<u32, ModbusRequest>,
    request_metadata_map: HashMap<u32, RequestMetaData>,
    in_flight: Option<InFlightRequest>,
    last_ts: Instant,
    state_entered_at: Instant,
    consecutive_stalls: u32,
}

impl ModbusSerialInterface {
    pub fn new() -> Self {
        let now = Instant::now();
        Self {
            baudrate: None,
            encoding: None,
            request_map: HashMap::new(),
            request_metadata_map: HashMap::new(),
            in_flight: None,
            response: None,
            last_message_size: 0,
            last_message_delay: 0,
            state: State::Uninitialized,
            last_ts: now,
            state_entered_at: now,
            last_message_id: 0,
            no_response_expected: false,
            consecutive_stalls: 0,
        }
    }

    pub const fn is_initialized(&self) -> bool {
        !matches!(self.state, State::Uninitialized)
    }

    pub fn add_request(
        &mut self,
        request_id: u32,
        priority: u32,
        request: ModbusRequest,
        no_response_expected: bool,
        delay: Option<u64>,
        retry_policy: RetryPolicy,
    ) {
        self.request_map.insert(request_id, request);
        self.request_metadata_map
            .entry(request_id)
            .and_modify(|metadata| metadata.retry_policy = retry_policy)
            .or_insert_with(|| RequestMetaData {
                priority,
                ignored_times: 0,
                extra_delay: delay,
                no_response_expected,
                retry_policy,
            });
    }

    /// Drops a queued request and prevents it from being retried if it is already on the wire.
    pub fn cancel_request(&mut self, request_id: u32) {
        self.request_map.remove(&request_id);
        self.request_metadata_map.remove(&request_id);
        if self
            .in_flight
            .as_ref()
            .is_some_and(|in_flight| in_flight.id == request_id)
        {
            self.in_flight = None;
        }
    }

    fn requeue_in_flight(&mut self) {
        let Some(mut in_flight) = self.in_flight.take() else {
            return;
        };
        let Some(retry_policy) = in_flight.metadata.retry_policy.next_attempt() else {
            return;
        };
        if self.request_map.contains_key(&in_flight.id) {
            return;
        }
        in_flight.metadata.retry_policy = retry_policy;
        self.request_map.insert(in_flight.id, in_flight.request);
        self.request_metadata_map
            .insert(in_flight.id, in_flight.metadata);
    }

    /// This is used internally to read the receive buffer of the el6021
    fn read_modbus_response(
        &mut self,
        serial_interface: &mut dyn SerialInterfaceDevice,
    ) -> Result<ModbusResponse, anyhow::Error> {
        let raw_response = serial_interface.serial_interface_read_message(0);
        let raw_response = match raw_response {
            Some(resp) => resp,
            None => {
                return Err(anyhow::anyhow!(
                    "read_modbus_response failed, no message was detected"
                ));
            }
        };
        let response = ModbusResponse::try_from(raw_response)?;
        self.last_message_size = response.data.len() + 4;
        self.state = State::WaitingForReceiveAccept;
        Ok(response)
    }

    /// This is used internally to fill the write buffer of the el6021 with the modbus request
    /// Decides what requests to send first by finding the one with the highest priority
    /// For example Highest Priority requests: ResetInverter StopMotor
    fn send_modbus_request(&mut self, serial_interface: &mut dyn SerialInterfaceDevice) {
        if self.request_map.is_empty() {
            return;
        }

        let (highest_id, delay, no_response_expected) = self
            .request_metadata_map
            .iter_mut()
            .map(|(key, value)| {
                let effective_priority = value.priority + value.ignored_times;
                (
                    *key,
                    effective_priority,
                    value.extra_delay.unwrap_or(0),
                    value.no_response_expected,
                )
            })
            .max_by_key(|(_, priority, _, _)| *priority)
            .map(|(key, _, delay, no_response)| (key, delay, no_response))
            .unwrap(); // Safe because we checked is_empty() above

        let request = &self.request_map[&highest_id];
        let modbus_request: Vec<u8> = request.clone().into();

        if serial_interface
            .serial_interface_write_message(0, modbus_request.clone())
            .is_err()
        {
            tracing::error!("ERROR: serial_interface.write_message has failed");
        } else {
            self.last_message_delay = delay;
            self.last_message_id = highest_id;
            self.no_response_expected = no_response_expected;
            self.in_flight = self
                .request_map
                .remove(&highest_id)
                .zip(self.request_metadata_map.remove(&highest_id))
                .map(|(request, metadata)| InFlightRequest {
                    id: highest_id,
                    request,
                    metadata: RequestMetaData {
                        ignored_times: 0,
                        ..metadata
                    },
                });
        }

        self.state = State::WaitingForRequestAccept;
        self.last_message_size = modbus_request.len();
    }

    pub fn initialize_communication_settings(
        &mut self,
        serial_interface: &mut dyn SerialInterfaceDevice,
    ) -> bool {
        let baudrate = serial_interface.get_baudrate(0);
        let encoding = serial_interface.get_serial_encoding(0);

        match (baudrate, encoding) {
            (Some(b), Some(e)) => {
                self.baudrate = Some(b);
                self.encoding = Some(e);
                true
            }
            _ => false,
        }
    }

    pub fn initialize(&mut self, serial_interface: &mut dyn SerialInterfaceDevice) -> bool {
        if matches!(self.state, State::Uninitialized) {
            let success = serial_interface.serial_interface_initialize(0);
            if success {
                self.state = State::ReadyToSend;
                self.initialize_communication_settings(serial_interface);
            }
            success
        } else {
            false
        }
    }

    fn increment_ignored_times(&mut self) {
        for metadata in self.request_metadata_map.values_mut() {
            metadata.ignored_times += 1;
        }
    }

    /// Modbus RTU has silent time between frames that needs to be adhered to, if you send before silent_time is over between frames, then there will be lost frames
    /// This silent time is needed to identify the start and end of messages
    /// This function also takes into account the time that the slave we are talking to needs to process our request
    /// bits: amount of bits sent per byte -> for a 8n1 coding: 8 data bits, 0 parity, 1 stop bit (1 start,1 stop) -> 10 bits
    /// machine_operation_delay_nano: Delay for the given operation in nanoseconds as specified by the slaves datasheet (example: mitsubishi csfr84 has 12ms for read write in RAM)
    /// baudrate: bits per second
    /// message_size: size of original message in bytes
    pub fn calculate_modbus_rtu_timeout(
        &self,
        machine_operation_delay: Duration,
        message_size: usize,
    ) -> Option<Duration> {
        let baudrate = self.baudrate?;
        let encoding = self.encoding?;

        let nanoseconds_per_bit = 1_000_000_000 / baudrate as u64;
        let nanoseconds_per_byte = encoding.total_bits() as u64 * nanoseconds_per_bit;

        let transmission_timeout = nanoseconds_per_byte * message_size as u64;
        let silent_time = (nanoseconds_per_byte * 35) / 10; // silent_time is 3.5x of character length

        let total_timeout =
            transmission_timeout + machine_operation_delay.as_nanos() as u64 + silent_time;
        Some(Duration::from_nanos(total_timeout))
    }

    pub const fn get_response(&self) -> Option<&ModbusResponse> {
        self.response.as_ref()
    }

    pub fn act(&mut self, now_ts: Instant, serial_interface: &mut dyn SerialInterfaceDevice) {
        let elapsed = now_ts.duration_since(self.last_ts);

        let timeout = self.calculate_modbus_rtu_timeout(
            Duration::from_nanos(self.last_message_delay),
            self.last_message_size,
        );

        let Some(timeout) = timeout else { return };

        if self.should_wait_before_step(now_ts, elapsed, timeout) {
            return;
        }

        self.last_ts = now_ts;
        self.response = None;
        match self.state {
            State::WaitingForResponse => self.poll_waiting_response(now_ts, serial_interface),
            State::ReadyToSend => {
                self.send_modbus_request(serial_interface);
                self.state_entered_at = now_ts;
                self.increment_ignored_times();
            }
            State::WaitingForReceiveAccept => {
                // Waste at least one Ethercat Cycle here to ensure that request/response stay in sync
                self.state = State::ReadyToSend;
                self.state_entered_at = now_ts;
            }
            State::WaitingForRequestAccept => {
                self.poll_waiting_request_accept(now_ts, serial_interface);
            }
            State::Reinitializing => self.poll_reinitializing(now_ts, serial_interface),
            State::Uninitialized => {}
        }
    }

    // Enforce inter-frame silent time before sending and wait for the initial
    // RTU response delay once upon entering WaitingForResponse (without
    // re-arming a full extra_delay wait on every subsequent poll).
    fn should_wait_before_step(
        &self,
        now_ts: Instant,
        elapsed: Duration,
        timeout: Duration,
    ) -> bool {
        match self.state {
            State::ReadyToSend => elapsed < timeout,
            State::WaitingForResponse => {
                now_ts.saturating_duration_since(self.state_entered_at) < timeout
            }
            State::Uninitialized
            | State::Reinitializing
            | State::WaitingForReceiveAccept
            | State::WaitingForRequestAccept => false,
        }
    }

    fn poll_waiting_response(
        &mut self,
        now_ts: Instant,
        serial_interface: &mut dyn SerialInterfaceDevice,
    ) {
        if let Ok(response) = self.read_modbus_response(serial_interface) {
            if self
                .in_flight
                .as_ref()
                .is_some_and(|in_flight| in_flight.is_acknowledged_by(&response))
            {
                self.in_flight = None;
            }
            self.requeue_in_flight();
            self.response = Some(response);
            self.consecutive_stalls = 0;
            self.state_entered_at = now_ts;
            return;
        }

        self.response = None;
        if self.no_response_expected {
            self.state = State::ReadyToSend;
            self.state_entered_at = now_ts;
            return;
        }

        let stall_timeout = self.response_stall_timeout();
        if now_ts.saturating_duration_since(self.state_entered_at) < stall_timeout {
            return;
        }

        self.record_stall_and_reinit(
            now_ts,
            serial_interface,
            "Modbus response stalled; re-initializing EL6021 serial handshake",
            Some(stall_timeout),
        );
    }

    fn poll_waiting_request_accept(
        &mut self,
        now_ts: Instant,
        serial_interface: &mut dyn SerialInterfaceDevice,
    ) {
        // An empty vec is used to check if we are finished with writing the message
        // This is to keep the Serialinterface more simple
        let Ok(finished) = serial_interface.serial_interface_write_message(0, vec![]) else {
            self.record_stall_and_reinit(
                now_ts,
                serial_interface,
                "Modbus request accept write error; re-initializing EL6021 serial handshake",
                None,
            );
            return;
        };

        if finished {
            self.state = State::WaitingForResponse;
            self.state_entered_at = now_ts;
            return;
        }

        if now_ts.saturating_duration_since(self.state_entered_at) >= TRANSACTION_STALL_TIMEOUT {
            self.record_stall_and_reinit(
                now_ts,
                serial_interface,
                "Modbus request accept stalled; re-initializing EL6021 serial handshake",
                None,
            );
        }
    }

    fn poll_reinitializing(
        &mut self,
        now_ts: Instant,
        serial_interface: &mut dyn SerialInterfaceDevice,
    ) {
        if serial_interface.serial_interface_initialize(0) {
            while serial_interface.serial_interface_read_message(0).is_some() {}
            self.initialize_communication_settings(serial_interface);
            self.state = State::ReadyToSend;
            self.state_entered_at = now_ts;
            return;
        }

        if now_ts.saturating_duration_since(self.state_entered_at) >= REINIT_TIMEOUT {
            self.record_stall_and_reinit(
                now_ts,
                serial_interface,
                "EL6021 serial re-initialization timed out; restarting init handshake",
                Some(REINIT_TIMEOUT),
            );
        }
    }

    fn record_stall_and_reinit(
        &mut self,
        now_ts: Instant,
        serial_interface: &mut dyn SerialInterfaceDevice,
        message: &'static str,
        timeout: Option<Duration>,
    ) {
        self.consecutive_stalls = self.consecutive_stalls.saturating_add(1);
        if Self::should_log_stall(self.consecutive_stalls) {
            let timeout_ms =
                timeout.map(|duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX));
            tracing::warn!(
                last_message_id = self.last_message_id,
                consecutive_stalls = self.consecutive_stalls,
                timeout_ms,
                "{message}"
            );
        }
        self.requeue_in_flight();
        self.begin_reinit(now_ts, serial_interface);
    }

    fn response_stall_timeout(&self) -> Duration {
        TRANSACTION_STALL_TIMEOUT + Duration::from_nanos(self.last_message_delay)
    }

    fn should_log_stall(consecutive_stalls: u32) -> bool {
        consecutive_stalls == 1 || consecutive_stalls == 10 || consecutive_stalls.is_multiple_of(60)
    }

    fn begin_reinit(&mut self, now_ts: Instant, serial_interface: &mut dyn SerialInterfaceDevice) {
        while serial_interface.serial_interface_read_message(0).is_some() {}
        serial_interface.serial_interface_reset_init(0);
        if serial_interface.serial_interface_initialize(0) {
            self.initialize_communication_settings(serial_interface);
            self.state = State::ReadyToSend;
        } else {
            self.state = State::Reinitializing;
        }
        self.state_entered_at = now_ts;
    }
}

#[cfg(test)]
mod tests {
    use qitech_lib::ethercat_hal::DeviceError;

    use super::*;

    struct StubSerialInterface {
        write_finished: bool,
        fail_poll_write: bool,
        writes: usize,
        init_calls: usize,
        init_cycles_remaining: usize,
        stale_rx: Vec<Vec<u8>>,
        written_messages: Vec<Vec<u8>>,
    }

    impl StubSerialInterface {
        fn new(write_finished: bool) -> Self {
            Self {
                write_finished,
                fail_poll_write: false,
                writes: 0,
                init_calls: 0,
                init_cycles_remaining: 0,
                stale_rx: Vec::new(),
                written_messages: Vec::new(),
            }
        }
    }

    impl SerialInterfaceDevice for StubSerialInterface {
        fn serial_interface_read_message(&mut self, _port: usize) -> Option<Vec<u8>> {
            self.stale_rx.pop()
        }

        fn serial_interface_write_message(
            &mut self,
            _port: usize,
            message: Vec<u8>,
        ) -> Result<bool, DeviceError> {
            if message.is_empty() && self.fail_poll_write {
                return Err(DeviceError::InvalidState {
                    device: "stub",
                    reason: "write failed",
                });
            }
            if !message.is_empty() {
                self.writes += 1;
                self.written_messages.push(message);
            }
            Ok(self.write_finished)
        }

        fn serial_interface_has_messages(&mut self, _port: usize) -> bool {
            !self.stale_rx.is_empty()
        }

        fn get_serial_encoding(&self, _port: usize) -> Option<SerialEncoding> {
            Some(SerialEncoding::Coding8N1)
        }

        fn get_baudrate(&self, _port: usize) -> Option<u32> {
            Some(19_200)
        }

        fn serial_interface_initialize(&mut self, _port: usize) -> bool {
            self.init_calls += 1;
            if self.init_cycles_remaining > 0 {
                self.init_cycles_remaining -= 1;
                false
            } else {
                true
            }
        }

        fn serial_interface_reset_init(&mut self, _port: usize) {}
    }

    fn dummy_request() -> ModbusRequest {
        ModbusRequest {
            slave_id: 1,
            function_code: ModbusFunctionCode::ReadHoldingRegister,
            data: vec![0x00, 0x01, 0x00, 0x01],
        }
    }

    #[test]
    fn param_clear_extra_delay_extends_response_stall_timeout() {
        let mut iface = ModbusSerialInterface::new();
        let mut dev = StubSerialInterface::new(true);
        assert!(iface.initialize(&mut dev));

        let param_clear_delay_ns = Duration::from_millis(5000).as_nanos() as u64;
        iface.add_request(
            1,
            10,
            dummy_request(),
            false,
            Some(param_clear_delay_ns),
            RetryPolicy::Never,
        );

        let t0 = Instant::now();
        iface.act(t0 + Duration::from_millis(50), &mut dev);
        assert!(matches!(iface.state, State::WaitingForRequestAccept));

        iface.act(t0 + Duration::from_millis(55), &mut dev);
        assert!(matches!(iface.state, State::WaitingForResponse));

        // At 5100 ms elapsed (past 5000 ms extra_delay, within 500 ms stall grace): still waiting
        iface.act(t0 + Duration::from_millis(5_155), &mut dev);
        assert!(matches!(iface.state, State::WaitingForResponse));
        assert_eq!(dev.init_calls, 1);

        // At 5500 ms elapsed (5000 ms extra_delay + 500 ms stall timeout): triggers re-init
        iface.act(t0 + Duration::from_millis(5_560), &mut dev);
        assert!(matches!(iface.state, State::ReadyToSend));
        assert_eq!(dev.init_calls, 2);
    }

    #[test]
    fn real_el6021_stall_triggers_genuine_hardware_reinit_handshake() {
        use qitech_lib::ethercat_hal_devices::NewEthercatDevice;
        use qitech_lib::ethercat_hal_devices::beckhoff_modules::el6021::EL6021;

        let mut iface = ModbusSerialInterface::new();
        let mut dev = EL6021::new();
        let init_req = |d: &EL6021| {
            d.rxpdo
                .com_rx_pdo_map_22_byte
                .as_ref()
                .expect("EL6021 default RxPDO 22-byte map should be present")
                .control
                .init_request
        };
        let set_init_accepted = |d: &mut EL6021, v: bool| {
            d.txpdo
                .com_tx_pdo_map_22_byte
                .as_mut()
                .expect("EL6021 default TxPDO 22-byte map should be present")
                .status
                .init_accepted = v;
        };

        // Complete initial EL6021 hardware init handshake.
        assert!(!iface.initialize(&mut dev));
        assert!(init_req(&dev));
        set_init_accepted(&mut dev, true);
        assert!(!iface.initialize(&mut dev));
        set_init_accepted(&mut dev, false);
        assert!(iface.initialize(&mut dev));
        assert!(matches!(iface.state, State::ReadyToSend));

        // Send a request; simulate terminal never toggling transmit_accepted -> stall at 500 ms.
        iface.add_request(1, 10, dummy_request(), false, Some(0), RetryPolicy::Never);
        let t0 = Instant::now();
        iface.act(t0 + Duration::from_millis(50), &mut dev);
        assert!(matches!(iface.state, State::WaitingForRequestAccept));

        iface.act(t0 + Duration::from_millis(560), &mut dev);
        assert!(matches!(iface.state, State::Reinitializing));
        assert!(
            init_req(&dev),
            "stall recovery must assert real EL6021 init_request bit"
        );

        // Terminal acknowledges re-init -> clears init_request -> completes re-init.
        set_init_accepted(&mut dev, true);
        iface.act(t0 + Duration::from_millis(561), &mut dev);
        assert!(matches!(iface.state, State::Reinitializing));
        assert!(!init_req(&dev));

        set_init_accepted(&mut dev, false);
        iface.act(t0 + Duration::from_millis(562), &mut dev);
        assert!(matches!(iface.state, State::ReadyToSend));
        assert_eq!(iface.consecutive_stalls, 1);
    }

    #[test]
    fn malformed_response_recovers_and_sends_queued_reset_command() {
        let mut iface = ModbusSerialInterface::new();
        let mut dev = StubSerialInterface::new(true);
        assert!(iface.initialize(&mut dev));
        assert_eq!(dev.init_calls, 1);

        iface.add_request(1, 10, dummy_request(), false, Some(0), RetryPolicy::Never);
        let t0 = Instant::now();
        iface.act(t0 + Duration::from_millis(50), &mut dev);
        assert!(matches!(iface.state, State::WaitingForRequestAccept));

        iface.act(t0 + Duration::from_millis(55), &mut dev);
        assert!(matches!(iface.state, State::WaitingForResponse));
        assert_eq!(dev.writes, 1);

        // Corrupt/truncated RTU frame arrives while a high-priority ResetInverter command is queued.
        dev.stale_rx.push(vec![0x01, 0x03, 0xFF]);
        let reset_request = ModbusRequest {
            slave_id: 1,
            function_code: ModbusFunctionCode::PresetHoldingRegister,
            data: vec![0x00, 0x08, 0x96, 0x96],
        };
        iface.add_request(2, 1, reset_request, false, Some(0), RetryPolicy::Never);

        // Malformed frame is rejected; stays in WaitingForResponse until stall timeout elapses.
        iface.act(t0 + Duration::from_millis(100), &mut dev);
        assert!(iface.response.is_none());
        assert!(matches!(iface.state, State::WaitingForResponse));

        // Stale RX byte queued before stall timeout must be flushed during re-init.
        dev.stale_rx.push(vec![0xDE, 0xAD]);

        // After 500 ms stall timeout, flushes RX, re-initializes EL6021, and returns to ReadyToSend.
        iface.act(t0 + Duration::from_millis(560), &mut dev);
        assert!(dev.stale_rx.is_empty());
        assert_eq!(dev.init_calls, 2);
        assert!(matches!(iface.state, State::ReadyToSend));

        // Next cycle transmits the queued ResetInverter command (function code 0x06).
        iface.act(t0 + Duration::from_millis(610), &mut dev);
        assert_eq!(dev.writes, 2);
        assert_eq!(iface.last_message_id, 2);
        assert!(matches!(iface.state, State::WaitingForRequestAccept));
        let last_written = dev
            .written_messages
            .last()
            .expect("queued reset request should have been written");
        assert_eq!(last_written[1], 0x06);
    }

    #[test]
    fn reinitializing_times_out_and_restarts_el6021_handshake() {
        use qitech_lib::ethercat_hal_devices::NewEthercatDevice;
        use qitech_lib::ethercat_hal_devices::beckhoff_modules::el6021::EL6021;

        let mut iface = ModbusSerialInterface::new();
        let mut dev = EL6021::new();
        let init_req = |d: &EL6021| {
            d.rxpdo
                .com_rx_pdo_map_22_byte
                .as_ref()
                .expect("EL6021 default RxPDO 22-byte map should be present")
                .control
                .init_request
        };
        let set_init_accepted = |d: &mut EL6021, v: bool| {
            d.txpdo
                .com_tx_pdo_map_22_byte
                .as_mut()
                .expect("EL6021 default TxPDO 22-byte map should be present")
                .status
                .init_accepted = v;
        };

        assert!(!iface.initialize(&mut dev));
        set_init_accepted(&mut dev, true);
        assert!(!iface.initialize(&mut dev));
        set_init_accepted(&mut dev, false);
        assert!(iface.initialize(&mut dev));

        // Stall into State::Reinitializing and leave init_accepted stuck false for >= REINIT_TIMEOUT.
        iface.add_request(1, 10, dummy_request(), false, Some(0), RetryPolicy::Never);
        let t0 = Instant::now();
        iface.act(t0 + Duration::from_millis(50), &mut dev);
        iface.act(t0 + Duration::from_millis(560), &mut dev);
        assert!(matches!(iface.state, State::Reinitializing));
        assert_eq!(iface.consecutive_stalls, 1);
        assert!(init_req(&dev));

        // Before REINIT_TIMEOUT: stays in Reinitializing without incrementing stalls.
        iface.act(t0 + Duration::from_millis(2_500), &mut dev);
        assert!(matches!(iface.state, State::Reinitializing));
        assert_eq!(iface.consecutive_stalls, 1);

        // At REINIT_TIMEOUT: restarts handshake cleanly and increments stalls.
        iface.act(t0 + Duration::from_millis(2_560), &mut dev);
        assert!(matches!(iface.state, State::Reinitializing));
        assert_eq!(iface.consecutive_stalls, 2);
        assert!(init_req(&dev));

        // Once terminal responds, completes re-init to ReadyToSend.
        set_init_accepted(&mut dev, true);
        iface.act(t0 + Duration::from_millis(2_561), &mut dev);
        set_init_accepted(&mut dev, false);
        iface.act(t0 + Duration::from_millis(2_562), &mut dev);
        assert!(matches!(iface.state, State::ReadyToSend));
    }

    #[test]
    fn request_accept_write_error_records_stall_and_reinitializes() {
        let mut iface = ModbusSerialInterface::new();
        let mut dev = StubSerialInterface::new(false);
        assert!(iface.initialize(&mut dev));
        assert_eq!(dev.init_calls, 1);

        iface.add_request(1, 10, dummy_request(), false, Some(0), RetryPolicy::Never);
        let t0 = Instant::now();
        iface.act(t0 + Duration::from_millis(50), &mut dev);
        assert!(matches!(iface.state, State::WaitingForRequestAccept));

        dev.fail_poll_write = true;
        iface.act(t0 + Duration::from_millis(55), &mut dev);
        assert_eq!(iface.consecutive_stalls, 1);
        assert_eq!(dev.init_calls, 2);
        assert!(matches!(iface.state, State::ReadyToSend));
    }
}
