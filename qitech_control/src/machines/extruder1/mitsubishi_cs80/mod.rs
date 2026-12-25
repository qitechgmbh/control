use std::collections::HashMap;
use std::time::Duration;
use std::time::Instant;

use bitvec::order::Lsb0;
use bitvec::slice::BitSlice;
use qitech_lib::ethercat_hal::io::serial_interface::SerialInterfaceDevice;
use qitech_lib::units::Frequency;
use qitech_lib::units::electric_current::centiampere;
use qitech_lib::units::electric_potential::volt;
use qitech_lib::units::f64::*;
use qitech_lib::units::frequency::centihertz;
use serde::Serialize;

use crate::modbus::ModbusFunctionCode;
use crate::modbus::ModbusRequest;
use crate::modbus::ModbusResponse;
use crate::modbus::modbus_serial_interface::ModbusSerialInterface;

/// How often the thermal load and the motor current limit are read. Both change slowly, so they
/// should not compete with the motor status for bus time.
const SLOW_POLL_INTERVAL: Duration = Duration::from_secs(1);

/// Specifies all System environment Variables
/// Register addresses are calculated as follows: Register-value 40002 -> address: 40002-40001 -> actual address in request:0x1
#[derive(Debug, Clone, Copy)]
enum MitsubishiCS80Register {
    /// Register 40002
    InverterReset,
    /// Register 40003
    //ParameterClear,
    /// Register 40004
    //AllParameterClear,
    /// Register 40006
    //ParamClearNonCommunication,
    /// Register 40007
    //AllParameterClearNonCommunication,
    /// Register 40009
    InverterStatusAndControl,
    /// Register 40010
    //OperationModeAndSetting,
    /// Register 40014
    RunningFrequencyRAM,
    /// Register 40015
    //RunningFrequencyEEPROM,
    /// Register 40201
    MotorStatus,
    /// Register 40261 (motor), 40262 (inverter)
    ThermalLoad,
    /// Register 40501, the most recent fault
    FaultRecord,
    /// Register 41009, Pr. 9 Electronic thermal O/L relay
    MotorCurrentLimit,
}

impl MitsubishiCS80Register {
    const fn address(self) -> u16 {
        match self {
            Self::InverterReset => 0x1,
            Self::InverterStatusAndControl => 0x8,
            Self::RunningFrequencyRAM => 0x0d,
            Self::MotorStatus => 0x00C8, // a0x00C8 = frequency , 0x00C9 = current ,0x00C10 = voltage
            Self::ThermalLoad => 0x0104,
            Self::FaultRecord => 0x01F4,
            Self::MotorCurrentLimit => 0x03F0,
        }
    }

    const fn address_be_bytes(self) -> [u8; 2] {
        self.address().to_be_bytes()
    }
}

/// These Requests Serve as Templates for controlling the inverter
#[derive(Debug, Clone, Copy, Eq, Hash, PartialEq)]
pub enum MitsubishiCS80Requests {
    None,
    /// Register 40002, Reset/Restart the Inverter
    ResetInverter,
    /// Register 40004, Clear ALL parameters
    ClearAllParameters,
    /// Register 40006, Clear a non communication parameter
    ClearNonCommunicationParameter,
    /// Register 40007, Clear all Non Communication related Parameters
    ClearNonCommunicationParameters,
    /// Register 40009, Read Inverter Status
    ReadInverterStatus,
    /// Register 40009, Stops the Motor
    StopMotor,
    /// Register 40009, Starts the Motor in Forward Rotation
    StartForwardRotation,
    /// Register 40009, Starts the Motor in Reverse Rotation
    StartReverseRotation,
    /// Register 40014, Read the current frequency the motor runs at (RAM)
    ReadRunningFrequency,
    /// Register 40014, Write the frequency
    WriteRunningFrequency,
    /// Read Register 40201, 40202 and 40203 frequency,current and voltage
    ReadMotorStatus,
    /// Write "Arbitrary" Parameters
    WriteParameter,
    /// Register 40501, Read the code of the most recent fault
    ReadFaultRecord,
    /// Register 40261 and 40262, Read how close motor and inverter are to an overload trip
    ReadThermalLoad,
    /// Register 41009, Read Pr. 9, the current the motor overload protection is set to
    ReadMotorCurrentLimit,
}

impl From<MitsubishiCS80Requests> for u32 {
    fn from(request: MitsubishiCS80Requests) -> Self {
        request as Self
    }
}

impl TryFrom<u32> for MitsubishiCS80Requests {
    type Error = ();

    fn try_from(value: u32) -> Result<Self, Self::Error> {
        match value {
            0 => Ok(Self::None),
            1 => Ok(Self::ResetInverter),
            2 => Ok(Self::ClearAllParameters),
            3 => Ok(Self::ClearNonCommunicationParameter),
            4 => Ok(Self::ClearNonCommunicationParameters),
            5 => Ok(Self::ReadInverterStatus),
            6 => Ok(Self::StopMotor),
            7 => Ok(Self::StartForwardRotation),
            8 => Ok(Self::StartReverseRotation),
            9 => Ok(Self::ReadRunningFrequency),
            10 => Ok(Self::WriteRunningFrequency),
            11 => Ok(Self::ReadMotorStatus),
            12 => Ok(Self::WriteParameter),
            13 => Ok(Self::ReadFaultRecord),
            14 => Ok(Self::ReadThermalLoad),
            15 => Ok(Self::ReadMotorCurrentLimit),
            _ => Err(()),
        }
    }
}

/*
    MitsubishiModbusRequest get executed by their priority
    Start and StopMotor are highest priority while writeRunningFrequency and readMotorFrequency are one lower
    lets say we had StartMotor and readMotorFrequency the order of execution is:
    1. StartMotor
    2. readMotorFrequency

    this is because StartMotor is higher priority
    Since the events do not need to be pushed into a queue this makes the inverter operation more stable

    Lets say one request "A" with priority 1 and one with 2 "B" are queued up, assume that request B is frequently used
    1. Request "B" is executed due to higher priority
    2. When B is added again request A has the same priority because it was ignored. B is executed once again
    3. B is added again, now A has an effective priority of 3, which is higher then B
*/
impl From<MitsubishiCS80Requests> for MitsubishiCS80Request {
    fn from(request: MitsubishiCS80Requests) -> Self {
        match request {
            MitsubishiCS80Requests::WriteRunningFrequency => {
                let reg_bytes = MitsubishiCS80Register::RunningFrequencyRAM.address_be_bytes();
                Self::new(
                    ModbusRequest {
                        slave_id: 1,
                        function_code: ModbusFunctionCode::PresetHoldingRegister,
                        data: vec![reg_bytes[0], reg_bytes[1], 0x0, 0x0],
                    },
                    request,
                    RequestType::OperationCommand,
                    u16::MAX - 1,
                )
            }
            MitsubishiCS80Requests::ReadInverterStatus => {
                let reg_bytes = MitsubishiCS80Register::InverterStatusAndControl.address_be_bytes();
                Self::new(
                    ModbusRequest {
                        slave_id: 1,
                        function_code: ModbusFunctionCode::ReadHoldingRegister,
                        data: vec![reg_bytes[0], reg_bytes[1], 0x00, 0x01], // Read 1 register
                    },
                    request,
                    RequestType::OperationCommand,
                    u16::MAX - 6, // Priority is -6 because we do not want to know the status as frequently as the frequency
                )
            }
            MitsubishiCS80Requests::StopMotor => {
                let reg_bytes = MitsubishiCS80Register::InverterStatusAndControl.address_be_bytes();
                Self::new(
                    ModbusRequest {
                        slave_id: 1,
                        function_code: ModbusFunctionCode::PresetHoldingRegister,
                        data: vec![reg_bytes[0], reg_bytes[1], 0x00, 0x01], // Value 1 to stop
                    },
                    request,
                    RequestType::OperationCommand,
                    u16::MAX, // StopMotor should have highest priority
                )
            }
            MitsubishiCS80Requests::StartForwardRotation => {
                let reg_bytes = MitsubishiCS80Register::InverterStatusAndControl.address_be_bytes();
                Self::new(
                    ModbusRequest {
                        slave_id: 1,
                        function_code: ModbusFunctionCode::PresetHoldingRegister,
                        data: vec![reg_bytes[0], reg_bytes[1], 0, 0b00000010], // Value 2 for forward rotation
                    },
                    request,
                    RequestType::OperationCommand,
                    u16::MAX - 1,
                )
            }
            MitsubishiCS80Requests::StartReverseRotation => {
                let reg_bytes = MitsubishiCS80Register::InverterStatusAndControl.address_be_bytes();
                Self::new(
                    ModbusRequest {
                        slave_id: 1,
                        function_code: ModbusFunctionCode::PresetHoldingRegister,
                        data: vec![reg_bytes[0], reg_bytes[1], 0, 0b00000100], // Value 4 for reverse rotation
                    },
                    request,
                    RequestType::OperationCommand,
                    u16::MAX - 1,
                )
            }
            MitsubishiCS80Requests::ReadRunningFrequency => {
                let reg_bytes = MitsubishiCS80Register::RunningFrequencyRAM.address_be_bytes();
                Self::new(
                    ModbusRequest {
                        slave_id: 1,
                        function_code: ModbusFunctionCode::ReadHoldingRegister,
                        data: vec![reg_bytes[0], reg_bytes[1], 0x00, 0x01], // Read 1 register
                    },
                    request,
                    RequestType::OperationCommand,
                    u16::MAX - 4,
                )
            }
            MitsubishiCS80Requests::ReadMotorStatus => {
                let reg_bytes = MitsubishiCS80Register::MotorStatus.address_be_bytes();
                Self::new(
                    ModbusRequest {
                        slave_id: 1,
                        function_code: ModbusFunctionCode::ReadHoldingRegister,
                        data: vec![reg_bytes[0], reg_bytes[1], 0x0, 0x3], // read 3 registers: 0x00C8 = frequency , 0x00C9 = current ,0x00C10 = voltage
                    },
                    request,
                    RequestType::OperationCommand,
                    u16::MAX - 2,
                )
            }
            MitsubishiCS80Requests::ReadFaultRecord => Self::read_registers(
                request,
                MitsubishiCS80Register::FaultRecord,
                1,
                // The manual lists it as read/write, not as a monitor register
                RequestType::ReadWrite,
            ),
            MitsubishiCS80Requests::ReadThermalLoad => Self::read_registers(
                request,
                MitsubishiCS80Register::ThermalLoad,
                2,
                RequestType::OperationCommand,
            ),
            MitsubishiCS80Requests::ReadMotorCurrentLimit => Self::read_registers(
                request,
                MitsubishiCS80Register::MotorCurrentLimit,
                1,
                RequestType::ReadWrite,
            ),
            MitsubishiCS80Requests::ResetInverter => {
                let reg_bytes = MitsubishiCS80Register::InverterReset.address_be_bytes();
                Self::new(
                    ModbusRequest {
                        slave_id: 1,
                        function_code: ModbusFunctionCode::PresetHoldingRegister,
                        data: vec![reg_bytes[0], reg_bytes[1], 0x0, 0b00000001],
                    },
                    request,
                    RequestType::Reset,
                    u16::MAX,
                )
            }
            MitsubishiCS80Requests::WriteParameter => Self::new(
                ModbusRequest {
                    slave_id: 1,
                    function_code: ModbusFunctionCode::PresetHoldingRegister,
                    data: vec![0x0, 0x0, 0x0, 0x0],
                },
                request,
                RequestType::ReadWrite,
                u16::MAX,
            ),

            // For unimplemented variants, return a default request
            _ => Self::new(
                ModbusRequest {
                    slave_id: 1,
                    function_code: ModbusFunctionCode::ReadHoldingRegister,
                    data: vec![0x0, 0x0, 0x0, 0x1],
                },
                request,
                RequestType::None,
                0,
            ),
        }
    }
}

// Serialize is needed so we can hash it
#[derive(Debug, Default, Clone, Copy, Serialize)]
pub struct MitsubishiCS80Status {
    pub running: bool,
    pub forward_running: bool,
    pub reverse_running: bool,
    pub su: bool,
    pub ol: bool,
    pub no_function: bool,
    pub fu: bool,
    pub abc_: bool,
    pub fault_occurence: bool,
}

#[derive(Debug, Default, Clone, Copy)]
pub struct MotorStatus {
    pub frequency: Frequency,
    pub current: ElectricCurrent,
    pub voltage: ElectricPotential,
}

/// Accumulated heat of the electronic thermal relays in percent. The inverter trips at 100 %.
#[derive(Debug, Default, Clone, Copy)]
pub struct ThermalLoad {
    /// Trips with E.THM
    pub motor: f64,
    /// Trips with E.THT
    pub inverter: f64,
}

#[derive(Debug)]
pub struct MitsubishiCS80 {
    /// The machine the inverter belongs to, for log messages
    machine: String,
    /// Exception each request was last answered with, so a repeating one is only logged once
    exceptions: HashMap<u32, u8>,
    // Communication
    pub status: MitsubishiCS80Status,
    pub motor_status: MotorStatus,
    pub thermal_load: ThermalLoad,
    /// Code of the active fault, `None` without a fault or until it has been read
    pub fault_code: Option<u8>,
    /// Pr. 9, `None` until it has been read or if the motor overload protection is disabled
    pub motor_current_limit: Option<ElectricCurrent>,
    last_slow_poll: Option<Instant>,
    modbus_serial_interface: ModbusSerialInterface,
}

#[derive(Debug, Clone, Copy)]
pub enum RequestType {
    None,
    /// Monitoring, Operation (start,stop etc) command, frequency setting (RAM), less than 12 milliseconds timeout for Response
    OperationCommand,
    /// Parameter Read/Write and Frequency (EEPROM), Less than 30 milliseconds timeout for Response
    ReadWrite,
    #[allow(unused)]
    /// Less than 5 seconds timeout for Response
    ParamClear,
    /// Supposedly no waiting time, however inverter takes a while to start ~300ms should be more than enough
    Reset,
}

impl RequestType {
    const fn timeout_duration(self) -> Duration {
        match self {
            Self::OperationCommand => Duration::from_millis(12),
            Self::ReadWrite => Duration::from_millis(30),
            Self::ParamClear => Duration::from_millis(5000),
            Self::Reset => Duration::from_millis(900),
            Self::None => Duration::from_millis(12),
        }
    }
}

// We need to know from the request queue which events are of what operation type, so that the correct timeout can be used
#[derive(Debug, Clone)]
pub struct MitsubishiCS80Request {
    request: ModbusRequest,
    control_request_type: MitsubishiCS80Requests,
    request_type: RequestType,
    priority: u16,
}

impl MitsubishiCS80Request {
    const fn new(
        request: ModbusRequest,
        control_request_type: MitsubishiCS80Requests,
        request_type: RequestType,
        priority: u16,
    ) -> Self {
        Self {
            request,
            control_request_type,
            request_type,
            priority,
        }
    }

    /// A low-priority read of `count` consecutive registers
    fn read_registers(
        request: MitsubishiCS80Requests,
        register: MitsubishiCS80Register,
        count: u8,
        request_type: RequestType,
    ) -> Self {
        let reg_bytes = register.address_be_bytes();
        Self::new(
            ModbusRequest {
                slave_id: 1,
                function_code: ModbusFunctionCode::ReadHoldingRegister,
                data: vec![reg_bytes[0], reg_bytes[1], 0x0, count],
            },
            request,
            request_type,
            u16::MAX - 6,
        )
    }
}

/// The register at `index` of a read response, whose data starts with a byte count
fn response_register(resp: &ModbusResponse, index: usize) -> Option<u16> {
    let start = 1 + index * 2;
    let bytes = resp.data.get(start..start + 2)?;
    Some(u16::from_be_bytes([bytes[0], bytes[1]]))
}

impl MitsubishiCS80 {
    pub fn new(machine: String) -> Self {
        Self {
            machine,
            exceptions: HashMap::new(),
            motor_status: MotorStatus::default(),
            status: MitsubishiCS80Status::default(),
            thermal_load: ThermalLoad::default(),
            fault_code: None,
            motor_current_limit: None,
            last_slow_poll: None,
            modbus_serial_interface: ModbusSerialInterface::new(),
        }
    }

    fn handle_motor_status(&mut self, resp: &ModbusResponse) {
        if resp.data.len() >= 7 {
            let freq_bytes = &resp.data[1..3]; // bytes 1 and 2 are needed
            let raw_frequency = u16::from_be_bytes([freq_bytes[0], freq_bytes[1]]) as f64;
            self.motor_status.frequency = Frequency::new::<centihertz>(raw_frequency);

            let electric_current_bytes = &resp.data[3..5];
            let raw_current =
                u16::from_be_bytes([electric_current_bytes[0], electric_current_bytes[1]]) as f64;
            self.motor_status.current = ElectricCurrent::new::<centiampere>(raw_current);

            let voltage_current_bytes = &resp.data[5..7];
            let raw_voltage =
                u16::from_be_bytes([voltage_current_bytes[0], voltage_current_bytes[1]]) as f64;
            // The register is in 0.1 V
            self.motor_status.voltage = ElectricPotential::new::<volt>(raw_voltage / 10.0);
        }
    }

    fn handle_read_inverter_status(&mut self, resp: &ModbusResponse) {
        if resp.data.len() < 3 {
            return;
        }

        let status_bytes: [u8; 2] = match resp.data[1..3].try_into() {
            Ok(bytes) => bytes,
            Err(_) => return,
        };

        let bits: &BitSlice<u8, Lsb0> = BitSlice::<_, Lsb0>::from_slice(&status_bytes);
        if bits.len() >= 16 {
            self.status = MitsubishiCS80Status {
                fault_occurence: bits[7],
                running: bits[8],
                forward_running: bits[9],
                reverse_running: bits[10],
                su: bits[11],
                ol: bits[12],
                no_function: bits[13],
                fu: bits[14],
                abc_: bits[15],
            };
        }

        if self.status.fault_occurence {
            self.add_request(MitsubishiCS80Requests::ReadFaultRecord.into());
        } else {
            // The fault record keeps past faults, so it only counts while a fault is active.
            self.fault_code = None;
        }
    }

    fn handle_fault_record(&mut self, resp: &ModbusResponse) {
        let Some(record) = response_register(resp, 0) else {
            return;
        };

        // Only the low byte holds the fault code, 0 is an empty record.
        let code = (record & 0xFF) as u8;
        self.fault_code = (self.status.fault_occurence && code != 0).then_some(code);
    }

    fn handle_thermal_load(&mut self, resp: &ModbusResponse) {
        let (Some(motor), Some(inverter)) =
            (response_register(resp, 0), response_register(resp, 1))
        else {
            return;
        };

        // Both registers are in 0.1 %
        self.thermal_load = ThermalLoad {
            motor: f64::from(motor) / 10.0,
            inverter: f64::from(inverter) / 10.0,
        };
    }

    fn handle_motor_current_limit(&mut self, resp: &ModbusResponse) {
        let Some(limit) = response_register(resp, 0) else {
            return;
        };

        // Pr. 9 = 0 disables the motor overload protection
        self.motor_current_limit =
            (limit != 0).then(|| ElectricCurrent::new::<centiampere>(f64::from(limit)));
    }

    fn handle_response(&mut self, control_request_type: u32) {
        let response_type = match MitsubishiCS80Requests::try_from(control_request_type) {
            Ok(request_type) => request_type,
            Err(_) => return,
        };

        if let Some(code) = self.modbus_serial_interface.get_exception() {
            if self.is_new_exception(control_request_type, code) {
                tracing::warn!(
                    "{}: inverter answered {response_type:?} (request {control_request_type}) with Modbus exception {code}",
                    self.machine
                );
            }
            return;
        }

        let Some(response) = self.modbus_serial_interface.get_response().cloned() else {
            return;
        };
        self.exceptions.remove(&control_request_type);

        match response_type {
            MitsubishiCS80Requests::ReadInverterStatus => {
                self.handle_read_inverter_status(&response);
            }
            MitsubishiCS80Requests::ReadMotorStatus => {
                self.handle_motor_status(&response);
            }
            MitsubishiCS80Requests::ReadFaultRecord => {
                self.handle_fault_record(&response);
            }
            MitsubishiCS80Requests::ReadThermalLoad => {
                self.handle_thermal_load(&response);
            }
            MitsubishiCS80Requests::ReadMotorCurrentLimit => {
                self.handle_motor_current_limit(&response);
            }
            // Other request types don't need response handling
            _ => {}
        }
    }

    /// False if the request already failed with the same code since its last good response
    fn is_new_exception(&mut self, control_request_type: u32, code: u8) -> bool {
        self.exceptions.insert(control_request_type, code) != Some(code)
    }

    fn convert_frequency_to_word(&self, frequency: Frequency) -> u16 {
        let scaled = frequency.get::<centihertz>(); // Convert Hz to 0.01 Hz units
        scaled.round() as u16
    }

    fn add_request(&mut self, request: MitsubishiCS80Request) {
        let no_response_expected = matches!(
            request.control_request_type,
            MitsubishiCS80Requests::None | MitsubishiCS80Requests::ResetInverter
        );

        self.modbus_serial_interface.add_request(
            request.control_request_type.into(),
            request.priority as u32,
            request.request,
            no_response_expected,
            Some(request.request_type.timeout_duration().as_nanos() as u32),
        );
    }

    pub fn stop_motor(&mut self) {
        self.add_request(MitsubishiCS80Requests::StopMotor.into());
    }

    pub fn set_frequency_target(&mut self, frequency: Frequency) {
        let mut request: MitsubishiCS80Request =
            MitsubishiCS80Requests::WriteRunningFrequency.into();
        let result = self.convert_frequency_to_word(frequency);
        let bytes = result.to_le_bytes();
        request.request.data[2] = bytes[1];
        request.request.data[3] = bytes[0];

        self.add_request(request);
    }

    pub fn set_rotation(&mut self, forward_rotation: bool) {
        let request = if forward_rotation {
            // Gearbox is inverted!
            MitsubishiCS80Requests::StartReverseRotation
        } else {
            MitsubishiCS80Requests::StartForwardRotation
        };
        self.add_request(request.into());
    }

    pub fn reset_inverter(&mut self) {
        self.add_request(MitsubishiCS80Requests::ResetInverter.into());
    }

    pub fn act(&mut self, now: Instant, serial_interface_device: &mut dyn SerialInterfaceDevice) {
        if !self.modbus_serial_interface.is_initialized() {
            if self
                .modbus_serial_interface
                .initialize(serial_interface_device)
            {
                println!("is_initialized now reset inverter");
                self.add_request(MitsubishiCS80Requests::ResetInverter.into());
            }
            return;
        }

        self.add_request(MitsubishiCS80Requests::ReadInverterStatus.into());
        self.add_request(MitsubishiCS80Requests::ReadMotorStatus.into());

        if self
            .last_slow_poll
            .is_none_or(|last| now.duration_since(last) >= SLOW_POLL_INTERVAL)
        {
            self.add_request(MitsubishiCS80Requests::ReadThermalLoad.into());
            self.add_request(MitsubishiCS80Requests::ReadMotorCurrentLimit.into());
            self.last_slow_poll = Some(now);
        }

        self.modbus_serial_interface
            .act(now, serial_interface_device);
        self.handle_response(self.modbus_serial_interface.last_message_id);
    }
}

#[cfg(test)]
mod tests {
    use qitech_lib::ethercat_hal::DeviceError;
    use qitech_lib::ethercat_hal::io::serial_interface::SerialEncoding;
    use qitech_lib::units::electric_current::ampere;

    use super::*;
    use crate::modbus::modbus_crc16;

    const FAULT: u16 = 1 << 15;

    fn inverter() -> MitsubishiCS80 {
        MitsubishiCS80::new("Extruder V3 (serial 1)".to_string())
    }

    fn response(registers: &[u16]) -> ModbusResponse {
        let mut data = vec![registers.len() as u8 * 2];
        data.extend(registers.iter().flat_map(|r| r.to_be_bytes()));

        ModbusResponse {
            slave_id: 1,
            function_code: ModbusFunctionCode::ReadHoldingRegister,
            data,
            crc: 0,
        }
    }

    #[test]
    fn request_ids_round_trip() {
        for request in [
            MitsubishiCS80Requests::ReadFaultRecord,
            MitsubishiCS80Requests::ReadThermalLoad,
            MitsubishiCS80Requests::ReadMotorCurrentLimit,
        ] {
            assert_eq!(
                MitsubishiCS80Requests::try_from(u32::from(request)),
                Ok(request)
            );
        }
    }

    #[test]
    fn reads_use_the_addresses_from_the_manual() {
        let data = |request: MitsubishiCS80Requests| {
            let request: MitsubishiCS80Request = request.into();
            request.request.data
        };
        let expected = |register: u16, count: u8| {
            let address = (register - 40001).to_be_bytes();
            vec![address[0], address[1], 0, count]
        };

        assert_eq!(
            data(MitsubishiCS80Requests::ReadFaultRecord),
            expected(40501, 1)
        );
        assert_eq!(
            data(MitsubishiCS80Requests::ReadThermalLoad),
            expected(40261, 2)
        );
        assert_eq!(
            data(MitsubishiCS80Requests::ReadMotorCurrentLimit),
            expected(41009, 1)
        );
    }

    #[test]
    fn motor_status_is_scaled() {
        let mut inverter = inverter();
        inverter.handle_motor_status(&response(&[5000, 320, 4000]));

        let status = inverter.motor_status;
        assert!((status.current.get::<ampere>() - 3.2).abs() < 1e-9);
        assert!((status.voltage.get::<volt>() - 400.0).abs() < 1e-9);
    }

    #[test]
    fn fault_code_follows_the_fault_bit() {
        let mut inverter = inverter();

        // An old record without an active fault
        inverter.handle_fault_record(&response(&[0x31]));
        assert_eq!(inverter.fault_code, None);

        inverter.handle_read_inverter_status(&response(&[FAULT]));
        assert_eq!(inverter.fault_code, None);
        inverter.handle_fault_record(&response(&[0x31]));
        assert_eq!(inverter.fault_code, Some(0x31));

        inverter.handle_read_inverter_status(&response(&[0]));
        assert_eq!(inverter.fault_code, None);
    }

    #[test]
    fn thermal_load_is_in_percent() {
        let mut inverter = inverter();
        inverter.handle_thermal_load(&response(&[853, 120]));

        assert!((inverter.thermal_load.motor - 85.3).abs() < 1e-9);
        assert!((inverter.thermal_load.inverter - 12.0).abs() < 1e-9);
    }

    #[test]
    fn motor_current_limit_of_zero_means_disabled() {
        let mut inverter = inverter();
        inverter.handle_motor_current_limit(&response(&[440]));
        let limit = inverter.motor_current_limit.expect("limit should be set");
        assert!((limit.get::<ampere>() - 4.4).abs() < 1e-9);

        inverter.handle_motor_current_limit(&response(&[0]));
        assert!(inverter.motor_current_limit.is_none());
    }

    #[test]
    fn truncated_responses_are_ignored() {
        let mut inverter = inverter();
        inverter.handle_thermal_load(&response(&[853]));
        inverter.handle_motor_current_limit(&response(&[]));

        assert_eq!(inverter.thermal_load.motor, 0.0);
        assert!(inverter.motor_current_limit.is_none());
    }

    /// Answers reads of `rejected` with exception 2 and every other read with zeros
    struct FakeInverter {
        rejected: Option<u16>,
        reply: Option<Vec<u8>>,
    }

    impl SerialInterfaceDevice for FakeInverter {
        fn serial_interface_read_message(&mut self, _port: usize) -> Option<Vec<u8>> {
            self.reply.take()
        }

        fn serial_interface_write_message(
            &mut self,
            _port: usize,
            message: Vec<u8>,
        ) -> Result<bool, DeviceError> {
            if message.is_empty() {
                return Ok(true);
            }

            let address = u16::from_be_bytes([message[2], message[3]]);
            let mut reply = if message[1] != 0x03 {
                message[..6].to_vec()
            } else if self.rejected == Some(address) {
                vec![1, 0x83, 2]
            } else {
                let bytes = message[5] * 2;
                [vec![1, 3, bytes], vec![0; bytes.into()]].concat()
            };
            reply.extend(modbus_crc16(&reply).to_le_bytes());
            self.reply = Some(reply);
            Ok(true)
        }

        fn serial_interface_has_messages(&mut self, _port: usize) -> bool {
            self.reply.is_some()
        }

        fn get_serial_encoding(&self, _port: usize) -> Option<SerialEncoding> {
            Some(SerialEncoding::Coding8N1)
        }

        fn get_baudrate(&self, _port: usize) -> Option<u32> {
            Some(19200)
        }

        fn serial_interface_initialize(&mut self, _port: usize) -> bool {
            true
        }
    }

    #[test]
    fn exceptions_are_remembered_until_the_request_succeeds() {
        let limit = u32::from(MitsubishiCS80Requests::ReadMotorCurrentLimit);
        let mut inverter = inverter();
        let mut device = FakeInverter {
            rejected: Some(MitsubishiCS80Register::MotorCurrentLimit.address()),
            reply: None,
        };
        let start = Instant::now();
        let mut run =
            |inverter: &mut MitsubishiCS80, device: &mut FakeInverter, seconds: [u64; 2]| {
                for ms in seconds[0] * 1000..seconds[1] * 1000 {
                    inverter.act(start + Duration::from_millis(ms), device);
                }
            };

        run(&mut inverter, &mut device, [0, 5]);
        assert_eq!(inverter.exceptions, HashMap::from([(limit, 2)]));

        device.rejected = None;
        run(&mut inverter, &mut device, [5, 10]);
        assert!(inverter.exceptions.is_empty());
    }

    #[test]
    fn a_repeating_exception_is_only_new_once() {
        let mut inverter = inverter();
        assert!(inverter.is_new_exception(13, 2));
        assert!(!inverter.is_new_exception(13, 2));
        assert!(inverter.is_new_exception(13, 1));
        assert!(inverter.is_new_exception(14, 1));
    }
}
