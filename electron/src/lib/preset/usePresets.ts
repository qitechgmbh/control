import {
  MachineIdentification,
  machineIdentificationEquals,
} from "@/machines/types";
import { usePresetStore } from "./presetStore";
import { Preset, presetSchema, PresetSchema } from "./preset";
import { deepEquals } from "@/lib/objects";
import { useEffect } from "react";
import { toastError } from "@/components/feedback/Toast";
import { z } from "zod";

export type Presets<T> = {
  get: () => Preset<T>[];
  createFromCurrentState: (name: string) => Preset<T>;
  updateFromCurrentState: (preset: Preset<T>) => Preset<T>;
  replaceData: (preset: Preset<T>, data: T | undefined) => void;
  remove: (preset: Preset<T>) => void;
  defaultPreset?: Preset<T>;
  isLatest: (preset: Preset<T>) => boolean;
  isActive: (preset: Preset<T>) => boolean;
  import: (json: any) => void;
};

export type UsePresetsParams<T> = {
  machine_identification: MachineIdentification;
  schemas: Map<number, PresetSchema<T>>;
  schemaVersion: number;
  currentState?: T;
  defaultState?: T;
};

export function usePresets<T>({
  machine_identification,
  schemas,
  schemaVersion,
  currentState,
  defaultState,
}: UsePresetsParams<T>): Presets<T> {
  const store = usePresetStore();

  const parsePreset = (preset: Preset<any>): Preset<T> | undefined => {
    const schema = schemas.get(preset.schemaVersion);

    if (schema === undefined) {
      toastError(
        `Unsupported Preset Version`,
        `Cannot load preset "${preset.name}" because version ${preset.schemaVersion} is not supported.`,
      );
      return undefined;
    }

    try {
      const parsed: Preset<T> = {
        ...preset,
        data: schema.parse(preset.data),
      };

      if (parsed.schemaVersion < schemaVersion) {
        parsed.schemaVersion = schemaVersion;
        store.update(parsed);
      }

      return parsed;
    } catch (e) {
      console.error(e);
      toastError(
        `Invalid Preset`,
        `Cannot load preset "${preset.name}" because validation has failed.`,
      );
    }

    return undefined;
  };

  const defaultPreset: Preset<T> | undefined =
    defaultState === undefined
      ? undefined
      : {
          id: -1,
          name: "Machine Defaults",
          machineIdentification: machine_identification,
          lastModified: new Date(0),
          schemaVersion,
          data: defaultState,
        };

  const createFromCurrentState = (name: string): Preset<T> => {
    const preset = store.insert({
      id: undefined,
      name,
      machineIdentification: machine_identification,
      lastModified: new Date(),
      schemaVersion,
      data: currentState,
    });

    return { ...preset, data: currentState };
  };

  const updateFromCurrentState = (preset: Preset<T>): Preset<T> => {
    if (!currentState) {
      return preset;
    }

    const data = currentState;

    const newPreset = {
      ...preset,
      lastModified: new Date(),
      data: { ...preset.data, ...data },
    };

    store.update(newPreset);

    return newPreset;
  };

  // Writes repaired data (e.g. defaults filled in for properties the preset
  // lacked) without touching lastModified, so the preset keeps its place.
  const replaceData = (preset: Preset<T>, data: T | undefined) => {
    if (preset.id === undefined || store.getById(preset.id) === undefined) {
      return;
    }

    store.update({ ...preset, data });
  };

  const getPresetsForMachine = (): Preset<T>[] =>
    [...store.presets]
      .sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime())
      .filter((preset) =>
        machineIdentificationEquals(
          preset.machineIdentification,
          machine_identification,
        ),
      )
      .map(parsePreset)
      .filter((p) => p !== undefined);

  // Keeps the "Latest Machine Settings" preset in sync with the machine.
  // Only writes when the data actually changed: `currentState` is a new object
  // on every render, and writing on every render made it very likely that a
  // write was in progress when the machine was switched off or rebooted.
  const syncLatestPreset = () => {
    // Nothing must be written before the stored presets are loaded, and an
    // unknown machine state must never overwrite the last known one.
    if (!store.hydrated || currentState === undefined) {
      return;
    }

    const latestPresetId = store.getLatestPresetId(machine_identification);
    const latest =
      latestPresetId === undefined ? undefined : store.getById(latestPresetId);

    if (latest === undefined) {
      const preset = store.insert({
        id: undefined,
        name: "Latest Machine Settings",
        machineIdentification: machine_identification,
        lastModified: new Date(),
        schemaVersion,
        data: currentState,
      });
      store.setLatestPresetId(machine_identification, preset.id);
      return;
    }

    if (
      latest.schemaVersion === schemaVersion &&
      deepEquals(latest.data ?? {}, currentState as object)
    ) {
      return;
    }

    store.update({
      ...latest,
      schemaVersion,
      data: currentState,
      lastModified: new Date(),
    });
  };

  useEffect(() => {
    syncLatestPreset();
  }, [currentState, store.hydrated]);

  const isLatest = (preset: Preset<T>) => {
    return preset.id === store.getLatestPresetId(machine_identification);
  };

  const isActive = (preset: Preset<T>) => {
    if (!currentState) {
      return false;
    }

    return deepEquals(currentState, preset.data ?? {});
  };

  const importPreset = (json: any) => {
    try {
      // Loose: `z.object()` would strip every setting. The machine's own schema
      // validates them in `parsePreset`.
      const anyPreset = presetSchema(z.looseObject({})).parse(json);

      if (
        !machineIdentificationEquals(
          anyPreset.machineIdentification,
          machine_identification,
        )
      ) {
        toastError(
          `Wrong Machine`,
          `The preset you entered is for a different machine`,
        );
        return;
      }

      const preset = parsePreset(anyPreset);

      if (preset !== undefined) {
        store.insert(preset);
      }
    } catch (e) {
      console.error(e);
      toastError(
        `Not a Preset File`,
        `Cannot import preset from file because validation has failed.`,
      );
    }
  };

  return {
    get: getPresetsForMachine,
    createFromCurrentState,
    remove: store.remove,
    updateFromCurrentState,
    replaceData,
    defaultPreset,
    isLatest,
    isActive,
    import: importPreset,
  };
}
