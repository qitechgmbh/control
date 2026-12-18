import { create } from "zustand";
import { Preset, presetSchema } from "./preset";
import { MachineIdentification } from "@/machines/types";
import { z } from "zod";
import { toastError } from "@/components/feedback/Toast";

const persistedPresetSchema = presetSchema(z.any()).extend({
  id: z.number().int().nonnegative(),
});

export type PersistedPreset = z.infer<typeof persistedPresetSchema>;

const latestPresetIdEntrySchema = z.tuple([z.string(), z.number()]);

/** On-disk format of presets.json. */
const presetFileSchema = z.object({
  version: z.literal(1),
  presets: z.array(z.unknown()).default([]),
  latestPresetIds: z.array(z.unknown()).default([]),
  quarantined: z.array(z.unknown()).default([]),
});

type PresetFile = z.infer<typeof presetFileSchema>;

/** Format written by the old zustand `persist` middleware into localStorage. */
const legacyLocalStorageSchema = z.object({
  state: z.object({
    presets: z.array(z.unknown()).default([]),
    latestPresetIds: z.array(z.unknown()).default([]),
  }),
});

const LEGACY_LOCAL_STORAGE_KEY = "preset-storage";

type PresetStoreData = {
  presets: PersistedPreset[];
  latestPresetIds: Map<string, number>;
  /**
   * Raw presets that failed validation on load. They are kept verbatim and
   * written back unchanged so a single broken entry can never cause the
   * other presets (or itself) to be lost.
   */
  quarantined: unknown[];
  /** True once presets have been loaded from disk. Nothing is saved before. */
  hydrated: boolean;
};

export type PresetStore = PresetStoreData & {
  insert: <T>(preset: Preset<T>) => PersistedPreset;
  update: <T>(preset: Preset<T>) => void;
  remove: <T>(preset: Preset<T>) => void;
  getById: (id: number) => PersistedPreset | undefined;

  setLatestPresetId: (
    machineIdentification: MachineIdentification,
    id: number,
  ) => void;
  getLatestPresetId: (
    machineIdentification: MachineIdentification,
  ) => number | undefined;
};

const machineKey = (m: MachineIdentification) => `${m.vendor}:${m.machine}`;

const quarantinedId = (raw: unknown): number | undefined => {
  if (typeof raw === "object" && raw !== null && "id" in raw) {
    const id = (raw as { id: unknown }).id;
    if (typeof id === "number" && Number.isFinite(id)) {
      return id;
    }
  }
  return undefined;
};

export const usePresetStore = create<PresetStore>()((set, get) => ({
  presets: [],
  latestPresetIds: new Map(),
  quarantined: [],
  hydrated: false,

  insert: <T>(preset: Preset<T>) => {
    const { presets, quarantined } = get();
    // Quarantined ids are reserved so they don't collide once repaired.
    const ids = [
      ...presets.map((p) => p.id),
      ...quarantined
        .map(quarantinedId)
        .filter((id): id is number => id !== undefined),
    ];
    const id = Math.max(0, ...ids) + 1;

    const persistedPreset: PersistedPreset = { ...preset, id };
    set({ presets: [...presets, persistedPreset] });

    return persistedPreset;
  },

  update: <T>(preset: Preset<T>) => {
    set({
      presets: get().presets.map((p) =>
        p.id === preset.id ? (preset as PersistedPreset) : p,
      ),
    });
  },

  remove: <T>(preset: Preset<T>) => {
    set({ presets: get().presets.filter((p) => p.id !== preset.id) });
  },

  getById: (id: number) => {
    return get().presets.find((preset) => preset.id === id);
  },

  setLatestPresetId: (
    machineIdentification: MachineIdentification,
    id: number,
  ) => {
    const latestPresetIds = new Map(get().latestPresetIds);
    latestPresetIds.set(machineKey(machineIdentification), id);
    set({ latestPresetIds });
  },

  getLatestPresetId: (machineIdentification: MachineIdentification) => {
    return get().latestPresetIds.get(machineKey(machineIdentification));
  },
}));

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/** Validates every entry on its own; invalid ones are quarantined, not dropped. */
function parseEntries(
  rawPresets: unknown[],
  rawLatestPresetIds: unknown[],
  previouslyQuarantined: unknown[],
): Omit<PresetStoreData, "hydrated"> {
  const presets: PersistedPreset[] = [];
  const quarantined: unknown[] = [];
  const seenIds = new Set<number>();

  for (const raw of [...rawPresets, ...previouslyQuarantined]) {
    const result = persistedPresetSchema.safeParse(raw);
    if (result.success && !seenIds.has(result.data.id)) {
      seenIds.add(result.data.id);
      presets.push(result.data);
    } else {
      if (!result.success) {
        console.error("Quarantining invalid preset", raw, result.error);
      }
      quarantined.push(raw);
    }
  }

  const latestPresetIds = new Map<string, number>();
  for (const raw of rawLatestPresetIds) {
    const result = latestPresetIdEntrySchema.safeParse(raw);
    if (result.success && seenIds.has(result.data[1])) {
      latestPresetIds.set(result.data[0], result.data[1]);
    }
  }

  return { presets, latestPresetIds, quarantined };
}

/**
 * Problems found while loading, as [title, message]. Presets load before the
 * UI is mounted, when a toast would be dropped, so they are kept for the
 * presets page to show.
 */
let startupNotices: [string, string][] = [];

/** Shows every problem found while loading once. */
export function showStartupNotices() {
  const notices = startupNotices;
  startupNotices = [];
  for (const [title, message] of notices) {
    toastError(title, message);
  }
}

/** Presets saved before presets.json existed. */
function readLegacyLocalStorage(): Omit<PresetStoreData, "hydrated"> | null {
  try {
    const str = localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
    if (!str) {
      return null;
    }
    const { state } = legacyLocalStorageSchema.parse(JSON.parse(str));
    return parseEntries(state.presets, state.latestPresetIds, []);
  } catch (e) {
    console.error("Could not read legacy presets from localStorage", e);
    startupNotices.push([
      "Old presets could not be loaded",
      "The presets saved by the previous version could not be read.",
    ]);
    return null;
  }
}

function serialize(state: PresetStoreData): string {
  const file: PresetFile = {
    version: 1,
    presets: state.presets,
    latestPresetIds: Array.from(state.latestPresetIds.entries()),
    quarantined: state.quarantined,
  };
  return JSON.stringify(file, null, 2);
}

// Writes are serialized and coalesced: at most one in flight, and only the
// most recent state is written afterwards.
let writeInFlight = false;
let pendingContent: string | null = null;
let lastWrittenContent: string | null = null;
let writesBlocked = false;

async function flushWrites() {
  if (writeInFlight || writesBlocked) {
    return;
  }
  writeInFlight = true;
  try {
    while (pendingContent !== null) {
      const content = pendingContent;
      pendingContent = null;
      if (content === lastWrittenContent) {
        continue;
      }
      const result = await window.presetStorage.write(content);
      if (result.status === "ok") {
        lastWrittenContent = content;
      } else {
        toastError("Saving presets failed", result.error);
      }
    }
  } finally {
    writeInFlight = false;
  }
}

function scheduleWrite(state: PresetStoreData) {
  pendingContent = serialize(state);
  void flushWrites();
}

async function hydrate() {
  let data: Omit<PresetStoreData, "hydrated"> | null = null;
  let migrated = false;

  try {
    const result = await window.presetStorage.read();
    if (result.status === "ok") {
      const file = presetFileSchema.parse(JSON.parse(result.content));
      data = parseEntries(file.presets, file.latestPresetIds, file.quarantined);
      lastWrittenContent = result.content;
      if (result.source === "backup") {
        startupNotices.push([
          "Presets loaded from backup",
          "presets.json is missing or could not be read. The latest changes may be missing.",
        ]);
      }
    } else if (result.status === "missing") {
      if (result.setAside.length > 0) {
        startupNotices.push([
          "Presets file was corrupt",
          `The presets could not be read. The files were kept as ${result.setAside.join(", ")}.`,
        ]);
      }
      data = readLegacyLocalStorage();
      migrated = data !== null;
    } else {
      throw new Error(result.error);
    }
  } catch (e) {
    console.error("Loading presets failed", e);
    // Do not overwrite whatever is on disk with an empty store.
    writesBlocked = true;
    startupNotices.push([
      "Loading presets failed",
      "Presets could not be loaded. Changes will not be saved until the app is restarted.",
    ]);
  }

  if (data !== null && data.quarantined.length > 0) {
    startupNotices.push([
      "Some presets are invalid",
      `${data.quarantined.length} preset(s) could not be loaded and were kept aside unchanged.`,
    ]);
  }

  usePresetStore.setState({ ...(data ?? {}), hydrated: true });

  if (migrated) {
    // Persist the migrated presets right away. The localStorage copy is left
    // untouched as a fallback.
    scheduleWrite(usePresetStore.getState());
  }
}

/**
 * Re-reads presets.json, e.g. after it was edited by hand. Local changes that
 * are not written yet always win: they will overwrite the file anyway.
 */
export async function reloadPresets() {
  if (!usePresetStore.getState().hydrated || hasLocalChanges()) {
    return;
  }

  const result = await window.presetStorage.read();
  if (
    result.status === "missing" &&
    result.setAside.length > 0 &&
    !writesBlocked
  ) {
    // Both files became unreadable while running: save what is in memory again,
    // otherwise it would be lost on the next start.
    toastError(
      "Presets file was corrupt",
      `The current presets were saved again. The unreadable files were kept as ${result.setAside.join(", ")}.`,
    );
    lastWrittenContent = null;
    scheduleWrite(usePresetStore.getState());
    return;
  }
  if (result.status !== "ok" || hasLocalChanges()) {
    // "missing": keep what is in memory, it will be written on the next change.
    return;
  }
  // Also true while running on the backup, which the user was already told.
  if (result.content === lastWrittenContent) {
    return;
  }
  if (result.source === "backup") {
    toastError(
      "presets.json is invalid",
      "The file could not be read, so the change was not loaded.",
    );
    return;
  }

  applyFileContent(result.content);
}

const hasLocalChanges = () => writeInFlight || pendingContent !== null;

function applyFileContent(content: string) {
  try {
    const file = presetFileSchema.parse(JSON.parse(content));
    const data = parseEntries(
      file.presets,
      file.latestPresetIds,
      file.quarantined,
    );
    lastWrittenContent = content;
    // A good file on disk means saving is safe again.
    writesBlocked = false;
    usePresetStore.setState(data);

    if (data.quarantined.length > 0) {
      toastError(
        "Some presets are invalid",
        `${data.quarantined.length} preset(s) could not be loaded and were kept aside unchanged.`,
      );
    }
  } catch (e) {
    console.error("Reloading presets failed", e);
    toastError(
      "presets.json is invalid",
      "The file could not be read, so the change was not loaded.",
    );
  }
}

usePresetStore.subscribe((state, prev) => {
  if (!state.hydrated || !prev.hydrated) {
    return;
  }
  if (
    state.presets !== prev.presets ||
    state.latestPresetIds !== prev.latestPresetIds ||
    state.quarantined !== prev.quarantined
  ) {
    scheduleWrite(state);
  }
});

void hydrate();

window.presetStorage.onChange(() => void reloadPresets());
