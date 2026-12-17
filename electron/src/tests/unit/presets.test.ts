import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { PresetsFileStore } from "@/helpers/ipc/presets/presets-file-store";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("@/components/feedback/Toast", () => ({ toastError }));

const machine = { vendor: 1, machine: 4 };
const preset = {
  id: 3,
  name: "PLA",
  lastModified: "2026-01-01T00:00:00.000Z",
  machineIdentification: machine,
  schemaVersion: 1,
  data: { rpm: 12 },
};
const fileContent = (presets: unknown[]) =>
  JSON.stringify({ version: 1, presets, latestPresetIds: [], quarantined: [] });

const write = vi.fn(async () => ({ status: "ok" as const }));
const writtenFile = () =>
  JSON.parse((write.mock.calls as unknown as string[][])[0][0]);

// jsdom's localStorage is not available on every Node version.
const stored = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => stored.set(key, value),
});

/** Loads a fresh store, as on app start. */
async function start(readResult: unknown) {
  vi.resetModules();
  Object.assign(window, {
    presetStorage: { read: async () => readResult, write, onChange: vi.fn() },
  });
  const { usePresetStore } = await import("@/lib/preset/presetStore");
  await waitFor(() => expect(usePresetStore.getState().hydrated).toBe(true));
  return usePresetStore;
}

beforeEach(() => {
  stored.clear();
  write.mockClear();
  toastError.mockClear();
});

describe("loading presets", () => {
  it("migrates presets from localStorage when there is no file yet", async () => {
    const legacy = JSON.stringify({
      state: { presets: [preset], latestPresetIds: [["1:4", 3]] },
      version: 0,
    });
    localStorage.setItem("preset-storage", legacy);

    const store = await start({ status: "missing", setAside: [] });

    expect(store.getState().presets).toMatchObject([
      { id: 3, name: "PLA", data: { rpm: 12 } },
    ]);
    expect(store.getState().getLatestPresetId(machine)).toBe(3);
    expect(writtenFile()).toMatchObject({
      presets: [preset],
      latestPresetIds: [["1:4", 3]],
    });
    expect(localStorage.getItem("preset-storage")).toBe(legacy);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("ignores localStorage once the file exists", async () => {
    localStorage.setItem(
      "preset-storage",
      JSON.stringify({ state: { presets: [preset], latestPresetIds: [] } }),
    );
    const store = await start({
      status: "ok",
      source: "main",
      content: fileContent([]),
    });
    expect(store.getState().presets).toEqual([]);
    expect(write).not.toHaveBeenCalled();
  });

  it("tells the user when the backup was loaded", async () => {
    const store = await start({
      status: "ok",
      source: "backup",
      content: fileContent([preset]),
    });
    expect(store.getState().presets).toHaveLength(1);
    expect(toastError).toHaveBeenCalledWith(
      "Presets loaded from backup",
      expect.any(String),
    );
  });

  it("tells the user where corrupt files were kept", async () => {
    await start({ status: "missing", setAside: ["presets.json.corrupt-x"] });
    expect(toastError).toHaveBeenCalledWith(
      "Presets file was corrupt",
      expect.stringContaining("presets.json.corrupt-x"),
    );
  });
});

describe("importing a preset", () => {
  it("keeps the settings from the file", async () => {
    const store = await start({ status: "missing", setAside: [] });
    const { usePresets } = await import("@/lib/preset/usePresets");
    const { result } = renderHook(() =>
      usePresets({
        machine_identification: machine,
        schemas: new Map([[1, z.object({ rpm: z.number() }).partial()]]),
        schemaVersion: 1,
      }),
    );
    act(() => result.current.import(preset));
    expect(store.getState().presets).toMatchObject([{ data: { rpm: 12 } }]);
  });
});

describe("PresetsFileStore", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "presets-"));
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  it("sets corrupt files aside and reports their names", () => {
    writeFileSync(path.join(dir, "presets.json"), "{");
    writeFileSync(path.join(dir, "presets.json.bak"), "{");
    const result = new PresetsFileStore(dir).read();
    if (result.status !== "missing") throw new Error(result.status);
    expect(result.setAside).toHaveLength(2);
    expect(readdirSync(dir).sort()).toEqual([...result.setAside].sort());
  });
});
