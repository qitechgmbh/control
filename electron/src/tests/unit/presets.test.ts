import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, Fragment } from "react";
import { z } from "zod";
import { PresetsFileStore } from "@/helpers/ipc/presets/presets-file-store";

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
    presetStorage: {
      // Corrupt files are only set aside, and reported, by the first read.
      read: vi
        .fn(async () => ({ status: "missing", setAside: [] }) as unknown)
        .mockResolvedValueOnce(readResult),
      write,
      onChange: vi.fn(),
    },
  });
  const { usePresetStore } = await import("@/lib/preset/presetStore");
  await waitFor(() => expect(usePresetStore.getState().hydrated).toBe(true));
  return usePresetStore;
}

/** Opens the presets page with the real toaster, after the app has started. */
async function openPresetsPage() {
  const { PresetsPage } = await import("@/components/preset/PresetsPage");
  const { Toaster } = await import("sonner");
  render(
    createElement(
      Fragment,
      null,
      createElement(Toaster),
      createElement(PresetsPage<{ rpm?: number }>, {
        machine_identification: machine,
        schemas: new Map([[1, z.object({ rpm: z.number() }).partial()]]),
        schemaVersion: 1,
        previewEntries: [],
        applyPreset: vi.fn(),
      }),
    ),
  );
}

beforeEach(() => {
  cleanup();
  stored.clear();
  write.mockClear();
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

  it("says on the presets page that the backup was loaded, once", async () => {
    const store = await start({
      status: "ok",
      source: "backup",
      content: fileContent([preset]),
    });
    expect(store.getState().presets).toHaveLength(1);

    await openPresetsPage();
    expect(await screen.findByText("Presets loaded from backup")).toBeVisible();
    expect(screen.queryByText("presets.json is invalid")).toBeNull();

    cleanup();
    await openPresetsPage();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByText("Presets loaded from backup")).toBeNull();
  });

  it("says on the presets page where corrupt files were kept", async () => {
    await start({ status: "missing", setAside: ["presets.json.corrupt-x"] });
    await openPresetsPage();
    expect(await screen.findByText(/presets\.json\.corrupt-x/)).toBeVisible();
  });

  it("saves the presets again when both files break while running", async () => {
    const content = fileContent([preset]);
    const store = await start({ status: "ok", source: "main", content });
    Object.assign(window.presetStorage, {
      read: async () => ({ status: "missing", setAside: ["presets.json.x"] }),
    });

    await openPresetsPage();

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(writtenFile()).toMatchObject({ presets: [preset] });
    expect(store.getState().presets).toHaveLength(1);
    expect(
      await screen.findByText(/saved again.*presets\.json\.x/),
    ).toBeVisible();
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
