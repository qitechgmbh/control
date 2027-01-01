use std::collections::HashMap;

use qitech_framework::EtherCATStatus;
use qitech_framework::MachineInstanceIdentification;
use qitech_framework::RuntimeReport;
use socketioxide::extract::SocketRef;

use crate::api::legacy;
use crate::api::legacy::socketio::events::EthercatDevicesEvent;
use crate::api::legacy::socketio::events::EthercatFramesLostEvent;
use crate::api::legacy::socketio::events::EthercatInterfaceDiscoveryEvent;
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
    ecat_frames_lost: Option<EthercatFramesLostEvent>,
}

impl MainNamespaceManager {
    pub fn add_socket(&mut self, socket: SocketRef) {
        tracing::info!("Adding new main namespace socket!");

        // A failed send must not drop the socket, or the UI stays connected
        // without ever receiving updates until it reconnects.
        for event in self.initial_socket_events() {
            if let Err(e) = socket.emit("event", &event) {
                tracing::error!("Failed to send initial state to new main socket: {e}");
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

    /// Returns the updated EtherCAT health snapshot if any counter, carrier state, or subdevice
    /// OP state changed in `report`.
    pub fn diff_ecat_frames_lost(&self, report: &RuntimeReport) -> Option<EthercatFramesLostEvent> {
        let ecat = &report.ethercat;
        let prev = self.ecat_frames_lost;

        let runtime_restarted = prev.is_some_and(|p| {
            ecat.failed_cycles_total < p.total
                || ecat.frame_losses_total < p.frame_losses_total
                || ecat.rescued_retries_total < p.rescued_retries_total
                || ecat.link_drops_total < p.link_drops_total
        });

        let new_disturbance = ecat.failed_cycles > 0
            || ecat.frame_losses_total > prev.map_or(0, |p| p.frame_losses_total)
            || ecat.rescued_retries_total > prev.map_or(0, |p| p.rescued_retries_total)
            || ecat.link_drops_total > prev.map_or(0, |p| p.link_drops_total);

        let last_consecutive = if ecat.failed_cycles > 0 {
            ecat.max_consecutive_failures
        } else if runtime_restarted {
            0
        } else {
            prev.map_or(0, |p| p.last_consecutive)
        };

        let last_failed_at = if new_disturbance {
            Some(report.timestamp.timestamp_millis())
        } else if runtime_restarted {
            None
        } else {
            prev.and_then(|p| p.last_failed_at)
        };

        let next = EthercatFramesLostEvent {
            total: ecat.failed_cycles_total,
            last_consecutive,
            last_failed_at,
            frame_losses_total: ecat.frame_losses_total,
            rescued_retries_total: ecat.rescued_retries_total,
            link_drops_total: ecat.link_drops_total,
            carrier_down: ecat.carrier_down,
            all_subdevices_operational: ecat.all_subdevices_operational,
        };

        if prev != Some(next) { Some(next) } else { None }
    }

    pub fn set_ecat_frames_lost(&mut self, frames_lost: EthercatFramesLostEvent) {
        self.ecat_frames_lost = Some(frames_lost);
        self.broadcast(SocketIOEvent::new("EthercatFramesLostEvent", frames_lost));
    }

    pub fn set_ecat_lost(&mut self, reason: &str) {
        self.ecat_devices = None;
        self.ecat_state = Some("lost");

        let mut lost = self.ecat_frames_lost.unwrap_or_default();
        lost.all_subdevices_operational = false;
        self.ecat_frames_lost = Some(lost);

        let frames_lost_event = SocketIOEvent::new("EthercatFramesLostEvent", lost);

        let devices_event = SocketIOEvent::new(
            "EthercatDevicesEvent",
            EthercatDevicesEvent::Error(reason.to_string()),
        );

        let state_event = SocketIOEvent::new(
            "EthercatStateEvent",
            EthercatDevicesEvent::State("lost".to_string()),
        );

        tracing::error!("EtherCAT lost: {reason}");
        self.broadcast(frames_lost_event);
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

    fn initial_socket_events(&self) -> Vec<SocketIOEvent> {
        let mut events = Vec::new();

        // Emit the latest health snapshot before EthercatStateEvent so fresh clients
        // connecting to an OP bus never observe an intermediate null/non-OP flash.
        if let Some(frames_lost) = self.ecat_frames_lost {
            events.push(SocketIOEvent::new("EthercatFramesLostEvent", frames_lost));
        }

        if let Some(state) = self.ecat_state {
            events.push(SocketIOEvent::new(
                "EthercatStateEvent",
                EthercatDevicesEvent::State(state.to_string()),
            ));
        }

        if let Some(interface) = self.ecat_interface.clone() {
            events.push(SocketIOEvent::new(
                "EthercatInterfaceDiscoveryEvent",
                interface,
            ));
        }

        if let Some(devices) = self.ecat_devices.clone() {
            events.push(SocketIOEvent::new(
                "EthercatDevicesEvent",
                EthercatDevicesEvent::Done(EthercatSetupDone { devices }),
            ));
        }

        if let Some(devices) = self.modbus_devices.clone() {
            events.push(SocketIOEvent::new(
                "ModbusDevicesEvent",
                ModbusDevicesEvent { devices },
            ));
        }

        if !self.machines.is_empty() {
            events.push(SocketIOEvent::new(
                "MachinesEvent",
                MachinesEvent {
                    machines: self.machines.values().cloned().collect(),
                },
            ));
        }

        events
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diff_ecat_frames_lost_emits_on_op_transitions_retries_link_drops_and_restarts() {
        let mut ns = MainNamespaceManager::default();
        assert!(ns.ecat_frames_lost.is_none());

        let mut report = RuntimeReport::default();
        report.ethercat.all_subdevices_operational = true;
        let initial_op = ns
            .diff_ecat_frames_lost(&report)
            .expect("first operational report should flip all_subdevices_operational true");
        assert!(initial_op.all_subdevices_operational);
        ns.set_ecat_frames_lost(initial_op);
        assert!(ns.diff_ecat_frames_lost(&report).is_none());

        // Subdevice leaves OP even when failed_cycles == 0 in the current report window.
        report.ethercat.all_subdevices_operational = false;
        let ev = ns
            .diff_ecat_frames_lost(&report)
            .expect("should emit when all_subdevices_operational flips false");
        assert!(!ev.all_subdevices_operational);
        assert_eq!(ev.total, 0);
        ns.set_ecat_frames_lost(ev);

        // Unchanged snapshot does not re-emit.
        assert!(ns.diff_ecat_frames_lost(&report).is_none());

        // Rescued retry without hard failure emits and updates last_failed_at.
        report.ethercat.rescued_retries_total = 2;
        report.ethercat.frame_losses_total = 2;
        let ev = ns
            .diff_ecat_frames_lost(&report)
            .expect("should emit on rescued retry");
        assert_eq!(ev.rescued_retries_total, 2);
        assert_eq!(ev.frame_losses_total, 2);
        assert!(ev.last_failed_at.is_some());
        ns.set_ecat_frames_lost(ev);

        // Link drop with carrier_down emits, then OP & carrier recovery emits.
        report.ethercat.failed_cycles = 1;
        report.ethercat.failed_cycles_total = 1;
        report.ethercat.max_consecutive_failures = 3;
        report.ethercat.link_drops_total = 1;
        report.ethercat.carrier_down = true;
        let ev = ns
            .diff_ecat_frames_lost(&report)
            .expect("should emit on link drop");
        assert_eq!(ev.link_drops_total, 1);
        assert!(ev.carrier_down);
        assert_eq!(ev.last_consecutive, 3);
        ns.set_ecat_frames_lost(ev);

        report.ethercat.failed_cycles = 0;
        report.ethercat.max_consecutive_failures = 0;
        report.ethercat.carrier_down = false;
        report.ethercat.all_subdevices_operational = true;
        let ev = ns
            .diff_ecat_frames_lost(&report)
            .expect("should emit when link and OP recover");
        assert!(!ev.carrier_down);
        assert!(ev.all_subdevices_operational);
        assert_eq!(ev.last_consecutive, 3);
        ns.set_ecat_frames_lost(ev);

        // Runtime restart resets cumulative totals and clears last_consecutive/last_failed_at.
        let mut fresh = RuntimeReport::default();
        fresh.ethercat.all_subdevices_operational = true;
        let ev = ns
            .diff_ecat_frames_lost(&fresh)
            .expect("should emit on runtime restart");
        assert_eq!(ev.total, 0);
        assert_eq!(ev.frame_losses_total, 0);
        assert_eq!(ev.link_drops_total, 0);
        assert_eq!(ev.last_consecutive, 0);
        assert_eq!(ev.last_failed_at, None);
        assert!(ev.all_subdevices_operational);
        ns.set_ecat_frames_lost(ev);

        // Fatal runtime loss marks all_subdevices_operational false.
        ns.set_ecat_lost("bus lost");
        assert!(
            ns.ecat_frames_lost
                .is_some_and(|snapshot| !snapshot.all_subdevices_operational)
        );
    }

    #[test]
    fn initial_socket_events_omit_frames_lost_before_first_report_and_emit_it_before_state() {
        let mut ns = MainNamespaceManager::default();
        ns.set_ecat_state(EtherCATStatus::Op);

        let before_report_names: Vec<&'static str> = ns
            .initial_socket_events()
            .into_iter()
            .map(|event| event.name)
            .collect();
        assert_eq!(before_report_names, vec!["EthercatStateEvent"]);

        let mut report = RuntimeReport::default();
        report.ethercat.all_subdevices_operational = true;
        let snapshot = ns
            .diff_ecat_frames_lost(&report)
            .expect("first report produces initial health snapshot");
        ns.set_ecat_frames_lost(snapshot);

        let after_report_names: Vec<&'static str> = ns
            .initial_socket_events()
            .into_iter()
            .map(|event| event.name)
            .collect();
        assert_eq!(
            after_report_names,
            vec!["EthercatFramesLostEvent", "EthercatStateEvent"]
        );
    }
}
