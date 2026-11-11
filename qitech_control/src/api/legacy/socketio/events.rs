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

<<<<<<< HEAD
<<<<<<< HEAD
=======
>>>>>>> d548674 (feat: add Ethercat interface discovery events and update handling (#1806))
// --- ethercat interface discovery event ---
#[derive(Debug, Serialize, Deserialize, Clone)]
pub enum EthercatInterfaceDiscoveryEvent {
    Discovering(bool),
    Done(String),
}

<<<<<<< HEAD
=======
>>>>>>> 1a0a3cd (handle Frame skips (#1798))
=======
>>>>>>> d548674 (feat: add Ethercat interface discovery events and update handling (#1806))
// --- ethercat frames lost event ---
#[derive(Debug, Serialize, Deserialize, Clone, Copy, Default, PartialEq, Eq)]
pub struct EthercatFramesLostEvent {
    /// frames lost since the runtime started
    pub total: u64,
    /// length of the most recent run of consecutive lost frames
    pub last_consecutive: u32,
    /// unix timestamp in ms of the report that contained the most recent lost frame
    pub last_failed_at: Option<i64>,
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
