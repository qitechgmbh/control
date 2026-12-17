import { describe, expect, test } from "vitest";
import { TimeSeries } from "@/lib/timeseries";
import {
  formatTemperature,
  getColdZones,
  isBelowTarget,
} from "@/machines/extruder/minExtrusionTemperature";

const zone = (
  title: string,
  value: number | null,
  wiring_error = false,
  target_temperature = 200,
) => ({
  title,
  heatingState: { target_temperature, wiring_error },
  temperature: {
    current: value === null ? null : { value, timestamp: 0 },
  } as TimeSeries,
});

describe("getColdZones", () => {
  test("lists only zones below the minimum", () => {
    expect(
      getColdZones([zone("Front", 149.9), zone("Back", 150)], 150),
    ).toEqual([{ title: "Front", temperature: 149.9, wiringError: false }]);
  });

  test("ignores the target temperature", () => {
    expect(getColdZones([zone("Front", 160)], 150)).toEqual([]);
  });

  test("reports unreadable zones without a temperature", () => {
    expect(
      getColdZones([zone("Front", 200, true), zone("Back", null)], 150),
    ).toEqual([
      { title: "Front", temperature: undefined, wiringError: true },
      { title: "Back", temperature: undefined, wiringError: false },
    ]);
  });

  test("blocks nothing at a minimum of 0, like the backend", () => {
    expect(
      getColdZones([zone("Front", 0), zone("Back", 200, true)], 0),
    ).toEqual([]);
  });
});

describe("isBelowTarget", () => {
  test("warns when a zone has no target", () => {
    expect(isBelowTarget([zone("Front", 200, false, 0)])).toBe(true);
  });

  test("warns below 90% of the 200 °C target", () => {
    expect(isBelowTarget([zone("Front", 200), zone("Back", 179)])).toBe(true);
    expect(isBelowTarget([zone("Front", 200), zone("Back", 180)])).toBe(false);
  });

  test("warns when a zone cannot be read", () => {
    expect(isBelowTarget([zone("Front", 200, true)])).toBe(true);
  });
});

describe("formatTemperature", () => {
  test("shows f32 readings without losing 0.1 °C", () => {
    expect(formatTemperature(Math.fround(149.9))).toBe("149.9 °C");
  });

  test("rounds down", () => {
    expect(formatTemperature(149.96)).toBe("149.9 °C");
  });
});
