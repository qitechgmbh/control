//! Modbus RTU framing for serial links that are driven synchronously from the act loop
//! (i.e. an EL6021 terminal reached through [`SerialInterfaceDevice`]).
//!
//! This is deliberately *not* `qitech_lib::modbus`, which is an async `tokio-modbus` client over a
//! host serial port and cannot drive an EtherCAT-attached terminal.
//!
//! [`SerialInterfaceDevice`]: qitech_lib::ethercat_hal::io::serial_interface::SerialInterfaceDevice

pub mod assignments;
pub mod discovery;
pub mod modbus_serial_interface;

use std::time::Duration;

use anyhow::Error;
use crc::CRC_16_MODBUS;
use crc::Crc;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ModbusFunctionCode {
    /// Read one or more Registers
    ReadHoldingRegister,
    /// Read Input register
    ReadInputRegister,
    /// write one Register Value
    PresetHoldingRegister,
    /// The response should echo back your request
    DiagnoseFunction,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum ModbusExceptionCode {
    None = 0,
    IllegalFunction = 1,
    IllegalDataAddress = 2,
    IllegalDataValue = 3,
    SlaveDeviceFailure = 4,
    Acknowledge = 5,
    SlaveDeviceBusy = 6,
    MemoryParityError = 8,
    GatewayPathUnavailable = 10,
    GatewayTargetDeviceFailedToRespond = 11,
    Unknown(u8), // For any unknown exception codes
}

impl From<ModbusExceptionCode> for u8 {
    fn from(code: ModbusExceptionCode) -> Self {
        match code {
            ModbusExceptionCode::None => 0,
            ModbusExceptionCode::IllegalFunction => 1,
            ModbusExceptionCode::IllegalDataAddress => 2,
            ModbusExceptionCode::IllegalDataValue => 3,
            ModbusExceptionCode::SlaveDeviceFailure => 4,
            ModbusExceptionCode::Acknowledge => 5,
            ModbusExceptionCode::SlaveDeviceBusy => 6,
            ModbusExceptionCode::MemoryParityError => 8,
            ModbusExceptionCode::GatewayPathUnavailable => 10,
            ModbusExceptionCode::GatewayTargetDeviceFailedToRespond => 11,
            ModbusExceptionCode::Unknown(code) => code,
        }
    }
}

impl From<u8> for ModbusExceptionCode {
    fn from(value: u8) -> Self {
        match value {
            0 => Self::None,
            1 => Self::IllegalFunction,
            2 => Self::IllegalDataAddress,
            3 => Self::IllegalDataValue,
            4 => Self::SlaveDeviceFailure,
            5 => Self::Acknowledge,
            6 => Self::SlaveDeviceBusy,
            8 => Self::MemoryParityError,
            10 => Self::GatewayPathUnavailable,
            11 => Self::GatewayTargetDeviceFailedToRespond,
            other => Self::Unknown(other),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModbusRequest {
    pub slave_id: u8,
    pub function_code: ModbusFunctionCode,
    pub data: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModbusResponse {
    pub slave_id: u8,
    pub function_code: ModbusFunctionCode, // needs to be u8 because of exceptions
    pub data: Vec<u8>,
    pub crc: u16,
}

impl TryFrom<u8> for ModbusFunctionCode {
    type Error = anyhow::Error;

    fn try_from(value: u8) -> Result<Self, Self::Error> {
        match value {
            0x03 => Ok(Self::ReadHoldingRegister),
            0x04 => Ok(Self::ReadInputRegister),
            0x06 => Ok(Self::PresetHoldingRegister),
            0x08 => Ok(Self::DiagnoseFunction),
            _ => Err(anyhow::anyhow!("Error: Modbus Function Code doesnt exist!")),
        }
    }
}

impl From<ModbusFunctionCode> for u8 {
    fn from(value: ModbusFunctionCode) -> Self {
        match value {
            ModbusFunctionCode::ReadHoldingRegister => 0x03,
            ModbusFunctionCode::ReadInputRegister => 0x04,
            ModbusFunctionCode::PresetHoldingRegister => 0x06,
            ModbusFunctionCode::DiagnoseFunction => 0x08,
        }
    }
}

impl From<ModbusRequest> for Vec<u8> {
    fn from(request: ModbusRequest) -> Self {
        let mut buffer = Self::new();

        buffer.push(request.slave_id);
        buffer.push(request.function_code.into()); // convert functioncode into u8 and push it
        buffer.extend_from_slice(&request.data); // this is the function specific data

        let length = buffer.len();
        let crc16_modbus: crc::Crc<u16> = crc::Crc::<u16>::new(&crc::CRC_16_MODBUS);
        let result_crc = crc16_modbus.checksum(&buffer[..length]);

        // convert u16 value to le_bytes and add it to the end of the frame
        buffer.extend_from_slice(&result_crc.to_le_bytes());

        buffer
    }
}
/// Computes Modbus CRC-16 using `crc` crate.
pub const fn modbus_crc16(data: &[u8]) -> u16 {
    let modbus: Crc<u16> = Crc::<u16>::new(&CRC_16_MODBUS);
    modbus.checksum(data)
}

// expects to be given the entire raw message
fn extract_crc(raw_data: &[u8]) -> Result<u16, Error> {
    if raw_data.len() < 5 {
        return Err(anyhow::anyhow!("Not enough data to extract CRC"));
    }

    let low_byte = raw_data[raw_data.len() - 2];
    let high_byte = raw_data[raw_data.len() - 1];

    let crc = u16::from_le_bytes([low_byte, high_byte]);
    Ok(crc)
}

/// The exception code if `raw_data` is a complete exception response: slave id, function code with
/// the top bit set, exception code and a valid CRC.
fn exception_code(raw_data: &[u8]) -> Option<u8> {
    let [_, function_code, code, crc_low, crc_high] = *raw_data else {
        return None;
    };

    let is_exception = function_code & 0x80 != 0
        && modbus_crc16(&raw_data[..3]) == u16::from_le_bytes([crc_low, crc_high]);

    is_exception.then_some(code)
}

impl TryFrom<Vec<u8>> for ModbusResponse {
    type Error = anyhow::Error;
    fn try_from(value: Vec<u8>) -> Result<Self, Error> {
        let crc = extract_crc(&value)?;

        let function_code_res = ModbusFunctionCode::try_from(value[1]);
        let function_code = function_code_res?;

        Ok(Self {
            slave_id: value[0],
            function_code,
            data: value[2..value.len() - 2].to_vec(), // get data without the crc
            crc,
        })
    }
}

#[allow(dead_code)]
pub const fn calculate_modbus_rtu_timeout(
    bits: u8,
    machine_operation_delay_nano: Duration,
    baudrate: u32,
    message_size: usize,
) -> Duration {
    let nanoseconds_per_bit: u64 = (1000000 / baudrate) as u64;
    let nanoseconds_per_byte: u64 = bits as u64 * nanoseconds_per_bit;

    let transmission_timeout: u64 = nanoseconds_per_byte * message_size as u64;
    let silent_time: u64 = (nanoseconds_per_byte * (35)) / 10_u64; // silent_time is 3.5x of character length,which is 11 bit for 8E1

    let mut full_timeout: u64 = transmission_timeout;
    full_timeout += machine_operation_delay_nano.as_nanos() as u64;
    full_timeout += silent_time;

    Duration::from_nanos(full_timeout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exception_code_needs_exception_bit_and_valid_crc() {
        let frame = |function_code: u8| {
            let mut frame = vec![0x01, function_code, 0x02];
            frame.extend(modbus_crc16(&frame).to_le_bytes());
            frame
        };

        assert_eq!(exception_code(&frame(0x83)), Some(2));
        assert_eq!(exception_code(&frame(0x03)), None);

        let mut corrupted = frame(0x83);
        corrupted[2] = 0x03;
        assert_eq!(exception_code(&corrupted), None);
    }

    #[test]
    fn test_modbus_vec_to_response() {
        // slave_id 0x11
        // func code 0x03
        // 6 bytes 0x06
        // the next 6 bytes are frequencies from an Mitsubishi Inverter -> 3 u16 values
        // crc 0x2c , 0xe6
        let response_raw = vec![
            0x11, 0x03, 0x06, 0x17, 0x70, 0x0b, 0xb8, 0x03, 0xe8, 0x2c, 0xe6,
        ];

        let response = ModbusResponse::try_from(response_raw.clone());

        // Expected result based on provided test data
        let expected = ModbusResponse {
            slave_id: 0x11,
            function_code: ModbusFunctionCode::ReadHoldingRegister,
            data: vec![0x06, 0x17, 0x70, 0x0b, 0xb8, 0x03, 0xe8],
            crc: u16::from_le_bytes([0x2c, 0xe6]),
        };

        let crc_expected: u16 = 58924;

        match &response {
            Ok(res) => assert_eq!(res.crc, crc_expected),
            Err(_) => todo!(),
        }

        match response {
            Ok(res) => assert_eq!(res, expected),
            Err(_) => todo!(),
        }
    }

    #[test]
    fn test_modbus_request_to_vec() {
        // Create a ModbusRequest for reading holding registers
        let request = ModbusRequest {
            slave_id: 0x01,
            function_code: ModbusFunctionCode::ReadHoldingRegister,
            data: vec![0x03, 0xeb, 0x00, 0x01], // Starting address 0x03EB (1003), read 1 register
        };

        // Convert the request to Vec<u8>
        let result: Vec<u8> = request.into();

        // Expected result based on provided test data
        let expected = vec![
            0x01, // slave addr
            0x03, // function code (ReadHoldingRegister)
            0x03, // starting addr Reg H
            0xeb, // starting addr Reg L
            0x00, // No of Points H
            0x01, // No of Points L
            244,  // CRC low byte (0xF4)
            122,  // CRC high byte (0x7A)
        ];

        assert_eq!(
            result, expected,
            "ModbusRequest conversion failed. Expected: {:?}, Got: {:?}",
            expected, result
        );
    }

    #[test]
    fn test_basic_timeout_calculation() {
        let res = calculate_modbus_rtu_timeout(10, Duration::from_nanos(0), 9600, 10);
        let nanoseconds = res.as_nanos();
        assert_eq!(nanoseconds, 14040);
    }

    #[test]
    fn test_machine_op_timeout_calculation() {
        let res = calculate_modbus_rtu_timeout(10, Duration::from_nanos(1200000), 9600, 10);
        let nanoseconds = res.as_nanos();
        let machine_delay = 1200000;
        assert_eq!(nanoseconds, 14040 + machine_delay);
    }

    #[test]
    fn test_bits_timeout_calculation() {
        let result_11_bits = calculate_modbus_rtu_timeout(11, Duration::from_nanos(0), 9600, 10);
        // nanoseconds_per_byte = 11 * 104 = 1144 ns
        // transmission_timeout = 1144 * 10 = 11440 ns
        // silent_time = (1144 * 35) / 10 = 4004 ns
        // full_timeout = 11440 + 0 + 4004 = 15444
        assert_eq!(result_11_bits.as_nanos(), 15444);

        let result_9_bits = calculate_modbus_rtu_timeout(9, Duration::from_nanos(0), 9600, 10);
        // nanoseconds_per_byte = 9 * 104 = 936 ns
        // transmission_timeout = 936 * 10 = 9360 ns
        // silent_time = (936 * 35) / 10 = 3276 ns
        // full_timeout = 9360 + 0 + 3276 = 12636 ns
        assert_eq!(result_9_bits.as_nanos(), 12636);
    }

    #[test]
    fn test_edge_cases() {
        // Test with zero message size
        let result_zero_size = calculate_modbus_rtu_timeout(10, Duration::from_nanos(0), 9600, 0);
        // transmission_timeout = 1040 * 0 = 0 ns
        // silent_time = 3640 ns
        // full_timeout = 0 + 0 + 3640 = 3640 ns
        assert_eq!(result_zero_size.as_nanos(), 3640);

        // Test with very high baudrate (edge case, not realistic)
        let result_high_baud =
            calculate_modbus_rtu_timeout(10, Duration::from_nanos(0), 10_000_000, 10);
        // nanoseconds_per_bit = 1000000 / 10_000_000 = 0 ns (integer division truncates)
        // This will result in zero timeout which might not be realistic
        // The function should handle this gracefully
        assert_eq!(result_high_baud.as_nanos(), 0);

        // Test with very large message (edge case)
        let result_large_msg =
            calculate_modbus_rtu_timeout(10, Duration::from_nanos(0), 9600, 1_000_000);
        // transmission_timeout = 1040 * 1_000_000 = 1,040,000,000 ns
        // silent_time = 3640 ns
        // full_timeout = 1,040,000,000 + 0 + 3640 = 1,040,003,640 ns
        assert_eq!(result_large_msg.as_nanos(), 1_040_003_640);
    }
}
