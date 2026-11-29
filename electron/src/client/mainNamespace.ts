import { StoreApi, useStore } from "zustand";
import { create } from "zustand";
import { z } from "zod";
import {
  EventHandler,
  createNamespaceHookImplementation,
  eventSchema,
  Event,
  handleEventValidationError,
  handleUnhandledEventError,
  NamespaceId,
  ThrottledStoreUpdater,
  serializeNamespaceId,
  useSocketioStore,
} from "./socketioStore";
import {
  deviceIdentification,
  machineIdentificationUnique,
} from "@/machines/types";
import { useRef } from "react";
import { rustEnum } from "@/lib/types";
import { produce } from "immer"; // <-- Added Import for state updates
import { toast } from "sonner";
import { resolveEthercatDisconnectError } from "./ethercatDisconnectNotice";

export type EthercatDevices = z.infer<typeof ethercatDevicesSchema>;
export const ethercatDevicesSchema = z.object({
  devices: z.array(
    z.object({
      configured_address: z.number().int(),
      name: z.string(),
      vendor_id: z.number().int(),
      product_id: z.number().int(),
      revision: z.number().int(),
      device_identification: deviceIdentification,
    }),
  ),
});

export const ethercatDevicesEventDataSchema = z
  .object({
    Initializing: z.boolean().optional(),
    Done: ethercatDevicesSchema.optional(),
    Error: z.string().optional(),
  })
  .check(rustEnum);

export type EthercatDevicesEventData = z.infer<
  typeof ethercatDevicesEventDataSchema
>;

export const ethercatDevicesEventSchema = eventSchema(
  ethercatDevicesEventDataSchema,
);

export type EthercatDevicesEvent = z.infer<typeof ethercatDevicesEventSchema>;

export const ethercatStateEventDataSchema = z.object({
  State: z.string(),
});

export type EthercatStateEventData = z.infer<
  typeof ethercatStateEventDataSchema
>;

export const ethercatStateEventSchema = eventSchema(
  ethercatStateEventDataSchema,
);

export type EthercatStateEvent = z.infer<typeof ethercatStateEventSchema>;

export const ethercatFramesLostEventDataSchema = z.object({
  total: z.number().int(),
  last_consecutive: z.number().int(),
  last_failed_at: z.number().int().nullable(),
});

export type EthercatFramesLostEventData = z.infer<
  typeof ethercatFramesLostEventDataSchema
>;

export const ethercatFramesLostEventSchema = eventSchema(
  ethercatFramesLostEventDataSchema,
);

export type EthercatFramesLostEvent = z.infer<
  typeof ethercatFramesLostEventSchema
>;

export const machinesEventDataSchema = z.object({
  machines: z.array(
    z.object({
      machine_identification_unique: machineIdentificationUnique,
      error: z.string().nullable(),
    }),
  ),
});

export type MachinesEventData = z.infer<typeof machinesEventDataSchema>;

export const machinesEventSchema = eventSchema(machinesEventDataSchema);

export type MachinesEvent = z.infer<typeof machinesEventSchema>;

export const modbusDeviceAssignmentSchema = z.object({
  machine_identification_unique: machineIdentificationUnique,
  slave_id: z.number().int(),
});

export type ModbusDeviceAssignment = z.infer<
  typeof modbusDeviceAssignmentSchema
>;

export const modbusDeviceSchema = z.object({
  port: z.string(),
  present: z.boolean(),
  device_node: z.string().nullable(),
  by_id: z.string().nullable(),
  description: z.string().nullable(),
  usb_vid: z.number().int().nullable(),
  usb_pid: z.number().int().nullable(),
  usb_serial: z.string().nullable(),
  assignment: modbusDeviceAssignmentSchema.nullable(),
});

export type ModbusDevice = z.infer<typeof modbusDeviceSchema>;

export const modbusDevicesEventDataSchema = z.object({
  devices: z.array(modbusDeviceSchema),
});

export type ModbusDevicesEventData = z.infer<
  typeof modbusDevicesEventDataSchema
>;

export const modbusDevicesEventSchema = eventSchema(
  modbusDevicesEventDataSchema,
);

export type ModbusDevicesEvent = z.infer<typeof modbusDevicesEventSchema>;

export const ethercatInterfaceDiscoveryEventDataSchema = z
  .object({
    Discovering: z.boolean().optional(),
    Done: z.string().optional(),
  })
  .check(rustEnum);

export type EthercatInterfaceDiscoveryEventData = z.infer<
  typeof ethercatInterfaceDiscoveryEventDataSchema
>;

export const ethercatInterfaceDiscoveryEventSchema = eventSchema(
  ethercatInterfaceDiscoveryEventDataSchema,
);

export type EthercatInterfaceDiscoveryEvent = z.infer<
  typeof ethercatInterfaceDiscoveryEventSchema
>;

export const mainNamespaceStoreSchema = z.object({
  ethercatDevices: ethercatDevicesEventSchema.nullable(),
  ethercatState: ethercatStateEventSchema.nullable(),
  ethercatFramesLost: ethercatFramesLostEventSchema.nullable(),
  machines: machinesEventSchema.nullable(),
  ethercatInterfaceDiscovery: ethercatInterfaceDiscoveryEventSchema.nullable(),
  modbusDevices: modbusDevicesEventSchema.nullable(),
  isIntentionalPreop: z.boolean(),
  lastEthercatDisconnectError: z
    .object({
      message: z.string(),
      ts: z.number(),
    })
    .nullable(),
});

export type MainNamespaceStore = z.infer<typeof mainNamespaceStoreSchema>;

export const createMainNamespaceStore = (): StoreApi<MainNamespaceStore> => {
  return create<MainNamespaceStore>()(() => ({
    ethercatDevices: null,
    ethercatState: null,
    ethercatFramesLost: null,
    machines: null,
    ethercatInterfaceDiscovery: null,
    modbusDevices: null,
    isIntentionalPreop: false,
    lastEthercatDisconnectError: null,
  }));
};

export const eventSchemaMap = {
  EthercatDevicesEvent: ethercatDevicesEventSchema,
  EthercatStateEvent: ethercatStateEventSchema,
  EthercatFramesLostEvent: ethercatFramesLostEventSchema,
  MachinesEvent: machinesEventSchema,
  ModbusDevicesEvent: modbusDevicesEventSchema,
  EthercatInterfaceDiscoveryEvent: ethercatInterfaceDiscoveryEventSchema,
};

export function mainMessageHandler(
  store: StoreApi<MainNamespaceStore>,
  _throttledUpdater: ThrottledStoreUpdater<MainNamespaceStore>,
): EventHandler {
  return (event: Event<any>) => {
    const eventName = event.name;

    try {
      if (eventName === "EthercatDevicesEvent") {
        const parsed = ethercatDevicesEventSchema.parse(event);
        const errorMessage = parsed.data.Error;
        if (errorMessage) {
          toast.error("EtherCAT Runtime Stopped", {
            description: errorMessage,
            duration: 15000,
          });
        }
        store.setState((state) => ({
          ...state,
          ethercatDevices: parsed,
          lastEthercatDisconnectError: errorMessage
            ? resolveEthercatDisconnectError(
                state.lastEthercatDisconnectError,
                {
                  kind: "devices_error",
                  message: errorMessage,
                  ts: parsed.ts,
                },
              )
            : parsed.data.Done
              ? resolveEthercatDisconnectError(
                  state.lastEthercatDisconnectError,
                  { kind: "devices_done" },
                )
              : state.lastEthercatDisconnectError,
        }));
      } else if (eventName === "EthercatStateEvent") {
        const parsed = ethercatStateEventSchema.parse(event);
        store.setState((state) => ({
          ...state,
          ethercatState: parsed,
          lastEthercatDisconnectError: resolveEthercatDisconnectError(
            state.lastEthercatDisconnectError,
            { kind: "state", state: parsed.data.State },
          ),
        }));
      } else if (eventName === "EthercatFramesLostEvent") {
        store.setState((state) => ({
          ...state,
          ethercatFramesLost: ethercatFramesLostEventSchema.parse(event),
        }));
      } else if (eventName === "MachinesEvent") {
        const validatedEvent = machinesEventSchema.parse(event);
        const currentMachinesState = store.getState().machines;

        if (currentMachinesState) {
          const oldMachines = currentMachinesState.data.machines;
          const newMachines = validatedEvent.data.machines;

          // Find machines that existed before but are missing in the new event payload
          const removedMachines = oldMachines.filter(
            (oldM) =>
              !newMachines.some(
                (newM) =>
                  newM.machine_identification_unique.serial ===
                  oldM.machine_identification_unique.serial,
              ),
          );

          // Disconnect and clean up each missing machine's socket namespace dynamically
          removedMachines.forEach((machine) => {
            const targetNamespaceId: NamespaceId = {
              type: "machine",
              machine_identification_unique:
                machine.machine_identification_unique,
            };
            const namespace_path = serializeNamespaceId(targetNamespaceId);

            // Access your global socketio store state out of context
            const socketStoreState = useSocketioStore.getState();
            const namespace = socketStoreState.namespaces[namespace_path];

            if (namespace) {
              console.log(
                `Cleaning up removed machine namespace: ${namespace_path}`,
              );
              useSocketioStore.setState(
                produce((state) => {
                  const ns = state.namespaces[namespace_path];
                  if (ns) {
                    ns.socket.disconnect();
                    ns.throttledUpdater.destroy();
                    delete state.namespaces[namespace_path];
                  }
                }),
              );
            }
          });
        }

        store.setState((state) => ({
          ...state,
          machines: validatedEvent,
        }));
      } else if (eventName === "EthercatInterfaceDiscoveryEvent") {
        store.setState((state) => ({
          ...state,
          ethercatInterfaceDiscovery:
            ethercatInterfaceDiscoveryEventSchema.parse(event),
        }));
      } else if (eventName === "ModbusDevicesEvent") {
        store.setState((state) => ({
          ...state,
          modbusDevices: event,
        }));
      } else {
        handleUnhandledEventError(eventName);
      }
    } catch (error) {
      if (error instanceof z.ZodError) {
        handleEventValidationError(error, eventName);
      } else {
        console.error(`Unexpected error processing ${eventName} event:`, error);
        throw error;
      }
    }
  };
}

export const mainNamespaceStore: StoreApi<MainNamespaceStore> =
  createMainNamespaceStore();

export const mainMessageHandlerInstance: EventHandler = mainMessageHandler(
  mainNamespaceStore,
  new ThrottledStoreUpdater(mainNamespaceStore),
);

const mainRoomImplementation = createNamespaceHookImplementation({
  createStore: () => mainNamespaceStore,
  createEventHandler: mainMessageHandler,
});

export function useMainNamespace(): MainNamespaceStore;
export function useMainNamespace<T>(selector: (s: MainNamespaceStore) => T): T;
export function useMainNamespace<T>(selector?: (s: MainNamespaceStore) => T) {
  const namespaceId = useRef({ type: "main" } satisfies NamespaceId);
  mainRoomImplementation(namespaceId.current);
  return useStore(mainNamespaceStore, selector ?? ((s) => s as unknown as T));
}
