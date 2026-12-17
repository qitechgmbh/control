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
import { ColdZone } from "./minExtrusionTemperature";

type Props = {
  /** The zones blocking extrusion; the dialog is open while this is set. */
  coldZones: ColdZone[] | null;
  minTemperature: number;
  onClose: () => void;
  onOpenSettings: () => void;
};

// Rounds down, so that 149.96 °C does not show up as 150.0 °C
const formatTemperature = (value: number) =>
  `${roundToDecimals(Math.floor(value * 10) / 10, 1)} °C`;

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
          {coldZones?.map(({ title, temperature }) => (
            <li key={title} className="flex justify-between">
              <span>{title}</span>
              <span className="font-mono">
                {temperature === undefined
                  ? "No reading, check sensor wiring"
                  : formatTemperature(temperature)}
              </span>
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
