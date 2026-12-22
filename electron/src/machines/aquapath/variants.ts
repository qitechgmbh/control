import { aquapath1, aquapath2 } from "@/machines/properties";
import { MachineProperties } from "@/machines/types";

/**
 * What differs between the Aquapath generations. Everything else (namespace,
 * mutations, pages) is shared.
 */
export type AquapathVariant = {
  properties: MachineProperties;
  /** False for the single-heated (2026) Aquapath: its left reservoir only cools. */
  leftCanHeat: boolean;
};

/** The 2025 Aquapath: both reservoirs heat and cool. */
export const dualHeatedAquapath: AquapathVariant = {
  properties: aquapath1,
  leftCanHeat: true,
};

/** The 2026 Aquapath: only the right reservoir has a heater. */
export const singleHeatedAquapath: AquapathVariant = {
  properties: aquapath2,
  leftCanHeat: false,
};
