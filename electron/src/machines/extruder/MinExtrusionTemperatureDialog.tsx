import React from "react";
import { TouchButton } from "@/components/touch/TouchButton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { roundToDecimals } from "@/lib/decimal";
import { ColdZone, formatTemperature } from "./minExtrusionTemperature";

type Props = {
  /** The zones blocking extrusion; the dialog is open while this is set. */
  coldZones: ColdZone[] | null;
  minTemperature: number;
  onClose: () => void;
  onOpenSettings: () => void;
};

function describeReading({ temperature, wiringError }: ColdZone): string {
  if (wiringError) return "No reading, check sensor wiring";
  if (temperature === undefined) return "No reading yet";
  return formatTemperature(temperature);
}

export function MinExtrusionTemperatureDialog({
  coldZones,
  minTemperature,
  onClose,
  onOpenSettings,
}: Props) {
  return (
    <Dialog
      open={coldZones !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Temperature too low to extrude</DialogTitle>
          <DialogDescription className="text-base">
            For safe operation, every heated zone must reach at least{" "}
            {roundToDecimals(minTemperature, 0)} °C before extruding. Cold
            material can damage the screw, barrel and motor.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-1">
          {coldZones?.map((zone) => (
            <li key={zone.title} className="flex justify-between">
              <span>{zone.title}</span>
              <span className="font-mono">{describeReading(zone)}</span>
            </li>
          ))}
        </ul>
        <p>
          You can change the minimum extrusion temperature in Config. Lowering
          it is at your own risk.
        </p>
        <DialogFooter>
          <TouchButton
            variant="outline"
            icon="lu:Settings"
            onClick={onOpenSettings}
          >
            Change minimum
          </TouchButton>
          <TouchButton onClick={onClose}>Don&apos;t extrude</TouchButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
