import { TimeSeries } from "@/lib/timeseries";
import { HeatingState } from "./extruder2/extruder2Namespace";

export type ExtrusionZone = {
  title: string;
  heatingState?: HeatingState;
  temperature: TimeSeries;
};

export type ColdZone = {
  title: string;
  /** Undefined when the sensor cannot be read. */
  temperature?: number;
};

/**
 * Zones that keep the backend from entering Extrude mode. Mirrors `can_extrude`
 * in `qitech_control/src/machines/extruder1/mod.rs`, so the operator gets an
 * explanation instead of a rejected command.
 */
export function getColdZones(
  zones: ExtrusionZone[],
  minTemperature: number,
): ColdZone[] {
  return zones.flatMap(({ title, heatingState, temperature }) => {
    // An unplugged sensor reads 0 °C in the backend
    const value = heatingState?.wiring_error
      ? undefined
      : temperature.current?.value;

    return (value ?? 0) < minTemperature ? [{ title, temperature: value }] : [];
  });
}

/**
 * Whether any zone is still below 90% of its target temperature. Only worth a
 * warning: the backend permits extruding as soon as the minimum is reached.
 */
export function isBelowTarget(zones: ExtrusionZone[]): boolean {
  return zones.some(({ heatingState, temperature }) => {
    const target = heatingState?.target_temperature ?? 1;
    const value = heatingState?.wiring_error
      ? 0
      : (temperature.current?.value ?? 0);

    return target <= 0 || value < 0.9 * target;
  });
}
