import { describe, expect, test } from "vitest";
import { TimeSeries } from "@/lib/timeseries";
import {
  getColdZones,
  isBelowTarget,
} from "@/machines/extruder/minExtrusionTemperature";

const zone = (title: string, value: number | null, wiring_error = false) => ({
  title,
  heatingState: { target_temperature: 200, wiring_error },
  temperature: {
    current: value === null ? null : { value, timestamp: 0 },
  } as TimeSeries,
});

describe("getColdZones", () => {
  test("lists only zones below the minimum", () => {
    expect(
      getColdZones([zone("Front", 149.9), zone("Back", 150)], 150),
    ).toEqual([{ title: "Front", temperature: 149.9 }]);
  });

  test("ignores the target temperature", () => {
    expect(getColdZones([zone("Front", 160)], 150)).toEqual([]);
  });

  test("reports unreadable zones without a temperature", () => {
    expect(
      getColdZones([zone("Front", 200, true), zone("Back", null)], 150),
    ).toEqual([
      { title: "Front", temperature: undefined },
      { title: "Back", temperature: undefined },
    ]);
  });
});

describe("isBelowTarget", () => {
  test("warns below 90% of the 200 °C target", () => {
    expect(isBelowTarget([zone("Front", 200), zone("Back", 179)])).toBe(true);
    expect(isBelowTarget([zone("Front", 200), zone("Back", 180)])).toBe(false);
  });

  test("warns when a zone cannot be read", () => {
    expect(isBelowTarget([zone("Front", 200, true)])).toBe(true);
  });
});
