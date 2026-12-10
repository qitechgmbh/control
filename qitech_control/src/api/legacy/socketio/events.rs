use std::time::SystemTime;
use std::time::UNIX_EPOCH;

use serde::Deserialize;
use serde::Serialize;

use crate::api::legacy;

#[derive(Debug, Clone, Serialize)]
pub struct SocketIOEvent {
    pub name: &'static str,
    pub data: serde_json::Value,
    pub ts: u64,
}

impl SocketIOEvent {
    pub fn new(name: &'static str, data: impl Serialize) -> Self {
        Self {
            name,
            data: serde_json::to_value(data).unwrap(),
            ts: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_millis() as u64,
        }
    }
}

// --- ethercat state event ---
#[derive(Debug, Serialize, Deserialize, Clone)]
pub enum EthercatDevicesEvent {
    State(String),
    Done(EthercatSetupDone),
    Error(String),
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct EthercatSetupDone {
    pub devices: Vec<legacy::EtherCATDeviceMetadata>,
}

// --- ethercat interface discovery event ---
#[derive(Debug, Serialize, Deserialize, Clone)]
pub enum EthercatInterfaceDiscoveryEvent {
    Discovering(bool),
    Done(String),
}

// --- ethercat frames lost event ---
#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
pub struct EthercatFramesLostEvent {
    /// hard cycle failures since the runtime started
    pub total: u64,
    /// length of the most recent run of consecutive hard cycle failures
    pub last_consecutive: u32,
    /// unix timestamp in ms of the report that contained the most recent disturbance
    pub last_failed_at: Option<i64>,
    /// lost frames (hard failures + rescued retries) observed while carrier was up
    pub frame_losses_total: u64,
    /// frames recovered internally via PDU retries
    pub rescued_retries_total: u64,
    /// distinct link-drop episodes where at least one cycle observed carrier_down
    pub link_drops_total: u64,
    /// true while the active disturbance episode reports link-down on the NIC
    pub carrier_down: bool,
    /// true when all discovered EtherCAT subdevices are currently in OP
    pub all_subdevices_operational: bool,
}

impl Default for EthercatFramesLostEvent {
    fn default() -> Self {
        Self {
            total: 0,
            last_consecutive: 0,
            last_failed_at: None,
            frame_losses_total: 0,
            rescued_retries_total: 0,
            link_drops_total: 0,
            carrier_down: false,
            all_subdevices_operational: true,
        }
    }
}

// --- machines event ---
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MachinesEvent {
    pub machines: Vec<MachineObj>,
}

// --- modbus rtu devices event ---
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ModbusDevicesEvent {
    pub devices: Vec<legacy::ModbusDeviceMetadata>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MachineObj {
    pub machine_identification_unique: legacy::LegacyMachineIdentificationUnique,
    pub error: Option<String>,
}
