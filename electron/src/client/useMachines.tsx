import {
  MachineProperties,
  MachineIdentificationUnique,
} from "@/machines/types";
import { MachinesEventData, useMainNamespace } from "./mainNamespace";
import { useSocketioStore } from "./socketioStore";
import {
  getVendorProperties,
  getMachineProperties,
  VendorProperties,
} from "@/machines/properties";

export type UseMachine = {
  machine_identification_unique: MachineIdentificationUnique;
  name: MachineProperties["name"];
  version: MachineProperties["version"];
  slug: MachineProperties["slug"];
  vendor: VendorProperties["name"];
  icon: MachineProperties["icon"];
};

function resolveValidMachines(
  rawMachines: MachinesEventData["machines"],
): UseMachine[] {
  return rawMachines
    .filter((machine) => machine.error === null)
    .map((machine) => {
      const machinePreset = getMachineProperties(
        machine.machine_identification_unique.machine_identification,
      );
      if (!machinePreset) {
        return undefined;
      }
      const vendorPreset = getVendorProperties(
        machinePreset.machine_identification.vendor,
      );
      if (!vendorPreset) {
        return undefined;
      }
      return {
        machine_identification_unique: machine.machine_identification_unique,
        name: machinePreset.name,
        version: machinePreset.version,
        slug: machinePreset.slug,
        vendor: vendorPreset.name,
        icon: machinePreset.icon,
      };
    })
    .filter((machine): machine is UseMachine => machine !== undefined);
}

// returns only valid machines
export function useMachines(): UseMachine[] {
  const { machines } = useMainNamespace();

  if (machines?.data) {
    return resolveValidMachines(machines.data.machines);
  }

  return [];
}

/**
 * Returns the last known connected machines when the EtherCAT bus or backend
 * has disconnected (> 30 s) so the sidebar keeps the machine entries visible
 * with their Link Lost status instead of making machines vanish silently.
 */
export function useLinkLostMachines(): UseMachine[] {
  const {
    machines,
    lastConnectedMachines,
    ethercatState,
    ethercatFramesLost,
    lastEthercatDisconnectError,
    isIntentionalPreop,
  } = useMainNamespace();
  const backendConnected = useSocketioStore((s) => s.backendConnected);

  if (isIntentionalPreop || lastConnectedMachines.length === 0) {
    return [];
  }

  const activeMachines = machines?.data
    ? resolveValidMachines(machines.data.machines)
    : [];
  if (activeMachines.length > 0) {
    return [];
  }

  const stateLower = ethercatState?.data.State.toLowerCase();
  const linkLost =
    !backendConnected ||
    stateLower === "lost" ||
    lastEthercatDisconnectError !== null ||
    ethercatFramesLost?.data.carrier_down === true;

  if (!linkLost) {
    return [];
  }

  return resolveValidMachines(lastConnectedMachines);
}

export type UseErroredMachine = {
  machine_identification_unique: MachineIdentificationUnique;
  name: string;
  error: string;
};

export function useErroredMachines(): UseErroredMachine[] {
  const { machines } = useMainNamespace();

  if (!machines?.data) {
    return [];
  }

  return machines.data.machines.flatMap((machine) => {
    if (machine.error === null) {
      return [];
    }
    const machinePreset = getMachineProperties(
      machine.machine_identification_unique.machine_identification,
    );
    return [
      {
        machine_identification_unique: machine.machine_identification_unique,
        name:
          machinePreset?.name ??
          `Machine #${machine.machine_identification_unique.serial}`,
        error: machine.error,
      },
    ];
  });
}
