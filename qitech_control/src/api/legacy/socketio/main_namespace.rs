use std::collections::HashMap;

use qitech_framework::EtherCATStatus;
use qitech_framework::MachineInstanceIdentification;
use qitech_framework::RuntimeReport;
use socketioxide::extract::SocketRef;

use crate::api::legacy;
use crate::api::legacy::socketio::events::EthercatDevicesEvent;
use crate::api::legacy::socketio::events::EthercatFramesLostEvent;
<<<<<<< HEAD
<<<<<<< HEAD
use crate::api::legacy::socketio::events::EthercatInterfaceDiscoveryEvent;
=======
>>>>>>> 1a0a3cd (handle Frame skips (#1798))
=======
use crate::api::legacy::socketio::events::EthercatInterfaceDiscoveryEvent;
>>>>>>> d548674 (feat: add Ethercat interface discovery events and update handling (#1806))
use crate::api::legacy::socketio::events::EthercatSetupDone;
use crate::api::legacy::socketio::events::MachineObj;
use crate::api::legacy::socketio::events::MachinesEvent;
use crate::api::legacy::socketio::events::ModbusDevicesEvent;
use crate::api::legacy::socketio::events::SocketIOEvent;

// --- main namespace ---
#[derive(Default, Clone)]
pub struct MainNamespaceManager {
    sockets: Vec<SocketRef>,
    machines: HashMap<MachineInstanceIdentification, MachineObj>,
    ecat_state: Option<&'static str>,
    ecat_interface: Option<EthercatInterfaceDiscoveryEvent>,
    ecat_devices: Option<Vec<legacy::EtherCATDeviceMetadata>>,
    modbus_devices: Option<Vec<legacy::ModbusDeviceMetadata>>,
    ecat_frames_lost: EthercatFramesLostEvent,
}

impl MainNamespaceManager {
    pub fn add_socket(&mut self, socket: SocketRef) {
        tracing::info!("Adding new main namespace socket!");

        // --- send the last recorded ether cat state ---
        if let Some(state) = self.ecat_state {
            let event = SocketIOEvent::new(
                "EthercatStateEvent",
                EthercatDevicesEvent::State(state.to_string()),
            );

            if let Err(e) = socket.emit("event", &event) {
                tracing::error!("Failed to send message to new socket: {e}");
                return;
            }
        }

        // --- send the ethercat interface discovery state ---
        if let Some(interface) = self.ecat_interface.clone() {
            let event = SocketIOEvent::new("EthercatInterfaceDiscoveryEvent", interface);

            if let Err(e) = socket.emit("event", &event) {
                tracing::error!("Failed to send message to new socket: {e}");
                return;
            }
        }

        // --- send the ecat devices if already recorded ---
        if let Some(devices) = self.ecat_devices.clone() {
            let event = SocketIOEvent::new(
                "EthercatDevicesEvent",
                EthercatDevicesEvent::Done(EthercatSetupDone { devices }),
            );

            if let Err(e) = socket.emit("event", &event) {
                tracing::error!("Failed to send message to new socket: {e}");
                return;
            }
        }

        // --- send the lost ethercat frames counter ---
        let event = SocketIOEvent::new("EthercatFramesLostEvent", self.ecat_frames_lost);

        if let Err(e) = socket.emit("event", &event) {
            tracing::error!("Failed to send message to new socket: {e}");
            return;
        }

        // --- send the modbus devices if already recorded ---
        if let Some(devices) = self.modbus_devices.clone() {
            let event = SocketIOEvent::new("ModbusDevicesEvent", ModbusDevicesEvent { devices });

            if let Err(e) = socket.emit("event", &event) {
                tracing::error!("Failed to send message to new socket: {e}");
                return;
            }
        }

        // --- send the machines list if any are already recorded ---
        if !self.machines.is_empty() {
            let event = SocketIOEvent::new(
                "MachinesEvent",
                MachinesEvent {
                    machines: self.machines.values().cloned().collect(),
                },
            );

            if let Err(e) = socket.emit("event", &event) {
                tracing::error!("Failed to send message to new socket: {e}");
                return;
            }
        }

        // --- store the socket ---
        self.sockets.push(socket);
    }

    pub fn set_ecat_state(&mut self, state: EtherCATStatus) {
        let state = match state {
            EtherCATStatus::NoInterface => "no interface",
            EtherCATStatus::Boot => "booting",
            EtherCATStatus::Init => "init",
            EtherCATStatus::PreOp => "preop",
            EtherCATStatus::PreopPdi => "preoppdi",
            EtherCATStatus::Op => "op",
        };

        let event = SocketIOEvent::new(
            "EthercatStateEvent",
            EthercatDevicesEvent::State(state.to_string()),
        );

        self.broadcast(event);
        self.ecat_state = Some(state);
    }

    pub fn set_ecat_interface(&mut self, interface: EthercatInterfaceDiscoveryEvent) {
        self.broadcast(SocketIOEvent::new(
            "EthercatInterfaceDiscoveryEvent",
            interface.clone(),
        ));
        self.ecat_interface = Some(interface);
    }

    pub fn set_ecat_devices(&mut self, devices: Vec<legacy::EtherCATDeviceMetadata>) {
        let event = SocketIOEvent::new(
            "EthercatDevicesEvent",
            EthercatDevicesEvent::Done(EthercatSetupDone {
                devices: devices.clone(),
            }),
        );

        self.broadcast(event);
        self.ecat_devices = Some(devices);
    }

    pub fn set_modbus_devices(&mut self, devices: Vec<legacy::ModbusDeviceMetadata>) {
        let event = SocketIOEvent::new(
            "ModbusDevicesEvent",
            ModbusDevicesEvent {
                devices: devices.clone(),
            },
        );

        self.broadcast(event);
        self.modbus_devices = Some(devices);
    }

    /// Returns the new lost frames counter if `report` changed it.
    pub fn diff_ecat_frames_lost(&self, report: &RuntimeReport) -> Option<EthercatFramesLostEvent> {
        let ecat = &report.ethercat;

        if ecat.failed_cycles > 0 {
            // --- the runtime counts consecutive failures across report windows,
            // so the window peak is the length of the run that is ongoing or just ended ---
            return Some(EthercatFramesLostEvent {
                total: ecat.failed_cycles_total,
                last_consecutive: ecat.max_consecutive_failures,
                last_failed_at: Some(report.timestamp.timestamp_millis()),
            });
        }

        // --- the total is not reset between reports, so a lower value means the runtime restarted ---
        if ecat.failed_cycles_total < self.ecat_frames_lost.total {
            return Some(EthercatFramesLostEvent {
                total: ecat.failed_cycles_total,
                ..Default::default()
            });
        }

        None
    }

    pub fn set_ecat_frames_lost(&mut self, frames_lost: EthercatFramesLostEvent) {
        self.ecat_frames_lost = frames_lost;
        self.broadcast(SocketIOEvent::new("EthercatFramesLostEvent", frames_lost));
    }

    pub fn set_ecat_lost(&mut self, reason: &str) {
        self.ecat_devices = None;
        self.ecat_state = Some("lost");

        let devices_event = SocketIOEvent::new(
            "EthercatDevicesEvent",
            EthercatDevicesEvent::Error(reason.to_string()),
        );

        let state_event = SocketIOEvent::new(
            "EthercatStateEvent",
            EthercatDevicesEvent::State("lost".to_string()),
        );

        tracing::error!("EtherCAT lost: {reason}");
        self.broadcast(devices_event);
        self.broadcast(state_event);

        for ident in self.machines.keys().cloned().collect::<Vec<_>>() {
            self.remove_machine(ident);
        }
    }

    pub fn add_machine(
        &mut self,
        ident: MachineInstanceIdentification,
        result: Result<(), String>,
    ) {
        self.machines.insert(
            ident,
            MachineObj {
                machine_identification_unique: legacy::LegacyMachineIdentificationUnique {
                    machine_identification: legacy::types::LegacyMachineIdentification {
                        vendor: ident.machine.vendor_id,
                        machine: ident.machine.machine_id,
                    },
                    serial: ident.serial,
                },
                error: result.err(),
            },
        );

        let event = SocketIOEvent::new(
            "MachinesEvent",
            MachinesEvent {
                machines: self.machines.values().cloned().collect(),
            },
        );

        tracing::info!("Added Machine: {ident}");
        self.broadcast(event);
    }

    pub fn remove_machine(&mut self, ident: MachineInstanceIdentification) {
        if self.machines.remove(&ident).is_none() {
            return;
        }

        // --- always broadcast, even if no machines are left ---
        // the frontend derives removals by diffing this snapshot
        let event = SocketIOEvent::new(
            "MachinesEvent",
            MachinesEvent {
                machines: self.machines.values().cloned().collect(),
            },
        );

        tracing::info!("Removed Machine: {ident}");
        self.broadcast(event);
    }

    fn broadcast(&mut self, event: SocketIOEvent) {
        self.sockets.retain(|socket| {
            match socket.emit("event", &event) {
                Ok(()) => true,

                // should not happen
                Err(socketioxide::SendError::Serialize(err)) => {
                    panic!("Who fucked up the payload?: {err}");
                }

                // channel full or disconnected
                Err(socketioxide::SendError::Socket(_)) => false,
            }
        });
    }
}
