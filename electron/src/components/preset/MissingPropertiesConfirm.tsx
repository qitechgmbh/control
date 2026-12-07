import React from "react";
import {
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TouchButton } from "../touch/TouchButton";
import { Icon } from "../Icon";
import { Separator } from "../ui/separator";
import {
  formatDefaultValue,
  formatPropertyPath,
  MissingProperty,
} from "@/lib/preset/missingProperties";

export type MissingPropertiesConfirmProps = {
  presetName: string;
  missingProperties: MissingProperty[];
  onCancel: () => void;
  onConfirm: () => void;
};

export function MissingPropertiesConfirm({
  presetName,
  missingProperties,
  onCancel,
  onConfirm,
}: MissingPropertiesConfirmProps) {
  // Without a known value there is nothing to apply or save.
  const hasUnknownValues = missingProperties.some(
    ({ defaultValue }) => defaultValue === undefined,
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex flex-row items-center gap-2">
          <Icon name="lu:TriangleAlert" className="text-amber-500" />
          <span>Preset is missing settings</span>
        </DialogTitle>
        <DialogDescription>
          The preset &quot;{presetName}&quot; was saved before these settings
          existed. If you continue, they will be set to the values below and
          written to the preset file, so the preset is complete from now on.
        </DialogDescription>
      </DialogHeader>
      <Separator />

      <div className="grid max-h-80 grid-cols-[65%_35%] gap-y-1 overflow-y-auto text-sm">
        <span className="font-semibold">Setting</span>
        <span className="font-semibold">Value</span>
        {missingProperties.map(({ path, defaultValue }) => (
          <React.Fragment key={path.join(".")}>
            <span>{formatPropertyPath(path)}</span>
            <span>{formatDefaultValue(defaultValue)}</span>
          </React.Fragment>
        ))}
      </div>

      {hasUnknownValues && (
        <div className="text-sm text-red-500">
          &quot;Machine Defaults&quot; has no value for some of these settings,
          so they cannot be filled in.
        </div>
      )}

      <Separator />
      <div className="flex flex-row gap-4">
        <TouchButton
          variant="outline"
          icon="lu:X"
          className="h-21 flex-1"
          onClick={onCancel}
        >
          Cancel
        </TouchButton>
        <TouchButton
          className="h-21 flex-1 flex-shrink-0"
          onClick={onConfirm}
          icon="lu:HardDriveDownload"
          disabled={hasUnknownValues}
        >
          Save and Apply
        </TouchButton>
      </div>
    </>
  );
}
