import { describe, expect, it } from "vitest";
import {
  getPresetPullerTargetSpeed,
  getPullerMaxTargetSpeed,
} from "@/machines/winder/winder2/pullerSpeed";

describe("getPullerMaxTargetSpeed", () => {
  it("divides the motor limit by the gear ratio", () => {
    expect(getPullerMaxTargetSpeed("OneToOne")).toBe(50);
    expect(getPullerMaxTargetSpeed("OneToFive")).toBe(10);
    expect(getPullerMaxTargetSpeed("OneToTen")).toBe(5);
  });
});

describe("getPresetPullerTargetSpeed", () => {
  it.each(["Pull", "Wind"] as const)(
    "limits to the current gear ratio in %s",
    (mode) => {
      expect(getPresetPullerTargetSpeed(30, "OneToOne", "OneToTen", mode)).toBe(
        5,
      );
      expect(getPresetPullerTargetSpeed(30, "OneToTen", "OneToOne", mode)).toBe(
        30,
      );
    },
  );

  it.each(["Standby", "Hold"] as const)(
    "limits to the preset's gear ratio in %s",
    (mode) => {
      expect(getPresetPullerTargetSpeed(30, "OneToOne", "OneToTen", mode)).toBe(
        30,
      );
      expect(getPresetPullerTargetSpeed(30, "OneToTen", "OneToOne", mode)).toBe(
        5,
      );
    },
  );

  it("keeps a speed below the limit", () => {
    expect(getPresetPullerTargetSpeed(3, "OneToTen", "OneToTen", "Wind")).toBe(
      3,
    );
  });
});
