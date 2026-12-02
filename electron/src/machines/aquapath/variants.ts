import { aquapath1, aquapath2 } from "@/machines/properties";
import { MachineProperties } from "@/machines/types";

/**
 * What differs between the Aquapath generations. Everything else (namespace,
 * mutations, pages) is shared.
 */
export type AquapathVariant = {
  properties: MachineProperties;
  /** The 2026 Aquapath (V2) has no heater on the left reservoir: it only cools. */
  leftCanHeat: boolean;
};

export const aquapath1Variant: AquapathVariant = {
  properties: aquapath1,
  leftCanHeat: true,
};

export const aquapath2Variant: AquapathVariant = {
  properties: aquapath2,
  leftCanHeat: false,
};
