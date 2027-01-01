use qitech_framework::MachineInstanceIdentification;
use qitech_framework::MachineSchema;
use qitech_framework::RuntimeEvent;
use qitech_framework::RuntimeInitEvent;
use qitech_framework::RuntimeReport;
use qitech_framework_hub::Listener;
use tokio::sync::mpsc;
use tokio::sync::watch;

use crate::api::LegacySharedState;
use crate::api::legacy;
use crate::api::legacy::socketio::events::EthercatInterfaceDiscoveryEvent;
use crate::api::types::SharedState;

pub struct SocketIODispatcher {
    pub state: SharedState,
    pub state_legacy: LegacySharedState,
    pub machines_dirty_rx: mpsc::Receiver<MachineInstanceIdentification>,
    runtime_lost_tx: watch::Sender<bool>,
}

impl SocketIODispatcher {
    pub fn new(
        state: SharedState,
        state_legacy: LegacySharedState,
        machines_dirty_rx: mpsc::Receiver<MachineInstanceIdentification>,
        runtime_lost_tx: watch::Sender<bool>,
    ) -> Self {
        Self {
            state,
            state_legacy,
            machines_dirty_rx,
            runtime_lost_tx,
        }
    }
}

impl Listener for SocketIODispatcher {
    fn on_schema_sync(&mut self, schema: &MachineSchema) {
        self.state
            .schemas
            .update(|schemas| _ = schemas.insert(schema.identification, schema.clone()));
    }

    fn on_init_event_received(&mut self, event: &RuntimeInitEvent) {
        match event.clone() {
            RuntimeInitEvent::EtherCATDiscoveryStarted => {
                self.state_legacy.ns_main.update(|ns| {
                    ns.set_ecat_interface(EthercatInterfaceDiscoveryEvent::Discovering(true))
                });
            }

            RuntimeInitEvent::EtherCATDiscoveryCompleted { interface } => {
                self.state_legacy.ns_main.update(|ns| {
                    ns.set_ecat_interface(EthercatInterfaceDiscoveryEvent::Done(interface))
                });
            }

            RuntimeInitEvent::EtherCATStateUpdate(state) => {
                self.state_legacy
                    .ns_main
                    .update(|ns| ns.set_ecat_state(state));
            }

            RuntimeInitEvent::EtherCATDeviceInitializationCompleted { devices } => {
                let mut devices_transformed = Vec::new();

                for dev in devices {
                    devices_transformed.push(legacy::EtherCATDeviceMetadata::from(dev));
                }

                self.state_legacy
                    .ns_main
                    .update(|ns| ns.set_ecat_devices(devices_transformed));
            }

            RuntimeInitEvent::MachineBuildCompleted { ident, result } => {
                let schemas = self.state.schemas.read();

                let Some(schema) = schemas.get(&ident.machine) else {
                    return;
                };

                self.state_legacy
                    .ns_main
                    .update(|ns| ns.add_machine(ident, result.map_err(|e| e.to_string())));

                self.state_legacy
                    .ns_machines
                    .update(|ns| ns.register(ident, schema));
            }

            _ => {}
        }
    }

    fn on_report_received(&mut self, report: &RuntimeReport) {
        let mut dirty_machines = Vec::new();

        loop {
            let Ok(ident) = self.machines_dirty_rx.try_recv() else {
                break;
            };

            dirty_machines.push(ident);
        }

        // --- apply machine additions/removals first, so records of a machine added
        // in this report (e.g. its `Registered` events) are not dropped ---
        for event in &report.events {
            match event {
                RuntimeEvent::AddedMachine { ident } => {
                    let schemas = self.state.schemas.read();

                    let Some(schema) = schemas.get(&ident.machine) else {
                        tracing::warn!(%ident, "added machine has no schema");
                        continue;
                    };

                    self.state_legacy
                        .ns_main
                        .update(|ns| ns.add_machine(*ident, Ok(())));

                    self.state_legacy
                        .ns_machines
                        .update(|ns| ns.register(*ident, schema));
                }
                RuntimeEvent::RemovedMachine { ident } => {
                    self.state_legacy
                        .ns_main
                        .update(|ns| ns.remove_machine(*ident));

                    self.state_legacy
                        .ns_machines
                        .update(|ns| ns.unregister(*ident));
                }
                _ => {}
            }
        }

        // --- reports arrive every few ms, only touch the main namespace on changes ---
        let frames_lost = self
            .state_legacy
            .ns_main
            .read()
            .diff_ecat_frames_lost(report);

        if let Some(frames_lost) = frames_lost {
            self.state_legacy
                .ns_main
                .update(|ns| ns.set_ecat_frames_lost(frames_lost));
        }

        self.state_legacy
            .ns_machines
            .update(|ns| ns.update(report, dirty_machines));
    }

    fn on_runtime_disconnected(&mut self) {
        self.state_legacy.ns_main.update(|ns| {
            ns.set_ecat_lost("EtherCAT connection lost. Restarting backend automatically.")
        });
        if self.runtime_lost_tx.send(true).is_err() {
            tracing::warn!("Runtime loss receiver already dropped before disconnect notification");
        }
    }
}
