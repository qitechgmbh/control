import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const { request, namespace } = vi.hoisted(() => {
  const heating = { target_temperature: 0 };
  const data = {
    heating_states: {
      front: heating,
      middle: heating,
      back: heating,
      nozzle: heating,
    },
    screw_state: { target_rpm: 0 },
    pressure_state: { target_bar: 0 },
    regulation_state: { uses_rpm: true },
    rotation_state: { forward: true },
    extruder_settings_state: {
      pressure_limit: 100,
      pressure_limit_enabled: true,
    },
    pid_settings: { pressure: { kp: 0.01, ki: 0, kd: 0.02 } },
  };
  return {
    request: vi.fn(),
    namespace: { state: { data }, defaultState: { data } },
  };
});

vi.mock("@/client/useClient", () => ({
  useMachineMutate: () => ({ request }),
}));
vi.mock("@/routes/routes", () => {
  const route = { useParams: () => ({ serial: "6" }) };
  return { extruder2Route: route, extruder3Route: route };
});
vi.mock("@/machines/extruder/extruder2/extruder2Namespace", () => ({
  heatingAlgorithmSchema: z.string(),
  useExtruder2Namespace: () => namespace,
}));
vi.mock("@/machines/extruder/extruder3/extruder3Namespace", () => ({
  heatingAlgorithmSchema: z.string(),
  useExtruder3Namespace: () => namespace,
}));

/** Opens the page with one stored preset and shows that preset. */
async function showPreset(version: 2 | 3, data: object) {
  vi.resetModules();
  const { extruder2, extruder3 } = await import("@/machines/properties");
  const content = JSON.stringify({
    version: 1,
    presets: [
      {
        id: 1,
        name: "PLA",
        lastModified: "2030-01-01T00:00:00.000Z",
        machineIdentification: (version === 2 ? extruder2 : extruder3)
          .machine_identification,
        schemaVersion: 1,
        data,
      },
    ],
  });
  Object.assign(window, {
    presetStorage: {
      read: async () => ({ status: "ok", source: "main", content }),
      write: async () => ({ status: "ok" }),
      onChange: vi.fn(),
    },
  });
  const Page =
    version === 2
      ? (await import("@/machines/extruder/extruder2/Extruder2PresetsPage"))
          .Extruder2PresetsPage
      : (await import("@/machines/extruder/extruder3/Extruder3PresetsPage"))
          .Extruder3PresetsPage;
  render(<Page />);
  await screen.findByText("PLA");
  fireEvent.click(screen.getAllByText("Show")[0]);
}

beforeEach(() => {
  cleanup();
  request.mockClear();
});

describe.each([2, 3] as const)("Extruder V%i presets", (version) => {
  it("applies all pressure PID gains in one request", async () => {
    await showPreset(version, {
      pidPressureKp: 0.5,
      pidPressureKi: 0.25,
      pidPressureKd: 0.125,
    });
    fireEvent.click(screen.getByText("Save and Apply"));

    const pid = request.mock.calls
      .map(([{ data }]) => data.SetPressurePidSettings)
      .filter(Boolean);
    expect(pid).toEqual([{ kp: 0.5, ki: 0.25, kd: 0.125 }]);
  });

  it("does not show a missing pressure limit switch as off", async () => {
    await showPreset(version, {});
    const label = screen.getByText("Enable Pressure Limit");
    expect(label.nextElementSibling?.nextElementSibling).toHaveTextContent(
      "N/A",
    );
  });
});
