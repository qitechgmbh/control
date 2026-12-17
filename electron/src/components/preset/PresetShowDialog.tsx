import { Preset } from "@/lib/preset/preset";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import React, { useState } from "react";
import { TouchButton } from "../touch/TouchButton";
import { DialogHeader } from "../ui/dialog";
import { Icon } from "../icons/Icon";
import { Separator } from "../ui/separator";
import { PresetPreviewEntries, PresetPreviewTable } from "./PresetPreviewTable";
import { MissingProperty } from "@/lib/preset/missingProperties";
import { MissingPropertiesWarning } from "./MissingPropertiesWarning";

export type PresetShowDialogProps<T> = {
  preset: Preset<T>;
  previewEntries: PresetPreviewEntries<T>;
  onApply: (preset: Preset<T>) => void;
  hideDate?: boolean;
  /** Properties the preset lacks; listed as a warning above the preview. */
  missingProperties?: MissingProperty[];
};

export function PresetShowDialog<T>({
  preset,
  onApply,
  previewEntries,
  hideDate,
  missingProperties = [],
}: PresetShowDialogProps<T>) {
  const [open, setOpen] = useState(false);

  const isMissingProperties = missingProperties.length > 0;
  // Without a known value there is nothing to apply or save.
  const hasUnknownValues = missingProperties.some(
    ({ defaultValue }) => defaultValue === undefined,
  );

  const handleApply = () => {
    setOpen(false);
    onApply(preset);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <TouchButton variant="outline" icon="lu:Eye" className="w-max">
          Show
        </TouchButton>
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex flex-row items-center gap-2">
            <Icon name="lu:Save" />
            <span className="w-100 text-center">{preset.name}</span>
          </DialogTitle>
          <DialogDescription>
            Applying presets carelessly might damage machines.
          </DialogDescription>
        </DialogHeader>
        <Separator />

        <div className="flex max-h-[60vh] flex-col gap-6 overflow-y-auto text-sm">
          {isMissingProperties && (
            <MissingPropertiesWarning missingProperties={missingProperties} />
          )}
          {!hideDate && (
            <div>
              Latest modification at{" "}
              {preset.lastModified.toLocaleString() || "N/A"}
            </div>
          )}
          <PresetPreviewTable entries={previewEntries} data={preset.data} />
        </div>

        <Separator />
        <div className="flex flex-row gap-4">
          <TouchButton
            variant="outline"
            icon="lu:X"
            className="h-21 flex-1"
            onClick={() => setOpen(false)}
          >
            Abort
          </TouchButton>

          <TouchButton
            className="h-21 flex-1 flex-shrink-0"
            onClick={handleApply}
            icon="lu:HardDriveDownload"
            disabled={hasUnknownValues}
          >
            {isMissingProperties ? "Save and Apply" : "Apply to Machine"}
          </TouchButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}
