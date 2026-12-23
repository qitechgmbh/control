import type { GearRatio, Mode } from "./winder2Namespace";

/**
 * Get the multiplier for a gear ratio
 */
export function getGearRatioMultiplier(
  gearRatio: GearRatio | undefined,
): number {
  switch (gearRatio) {
    case "OneToOne":
      return 1.0;
    case "OneToFive":
      return 5.0;
    case "OneToTen":
      return 10.0;
    default:
      return 1.0;
  }
}

/** Maximum puller motor speed in m/min */
const PULLER_MAX_MOTOR_SPEED = 50;

/** Maximum line speed in m/min the puller can reach with a gear ratio */
export function getPullerMaxTargetSpeed(
  gearRatio: GearRatio | undefined,
): number {
  return PULLER_MAX_MOTOR_SPEED / getGearRatioMultiplier(gearRatio);
}

/** The gear ratio and puller direction are locked while the puller runs */
export function isPullerRunningInMode(mode: Mode | undefined): boolean {
  return mode === "Pull" || mode === "Wind";
}

/**
 * Target speed in m/min to apply from a preset. While the puller runs, the
 * preset's gear ratio is not applied, so the current ratio limits the speed.
 */
export function getPresetPullerTargetSpeed(
  presetTargetSpeed: number,
  presetGearRatio: GearRatio,
  currentGearRatio: GearRatio | undefined,
  mode: Mode | undefined,
): number {
  const gearRatio = isPullerRunningInMode(mode)
    ? currentGearRatio
    : presetGearRatio;
  return Math.min(presetTargetSpeed, getPullerMaxTargetSpeed(gearRatio));
}
