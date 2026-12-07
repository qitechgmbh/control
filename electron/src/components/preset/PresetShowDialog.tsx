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
import { Icon } from "../Icon";
import { Separator } from "../ui/separator";
import { PresetPreviewEntries, PresetPreviewTable } from "./PresetPreviewTable";
import { MissingProperty } from "@/lib/preset/missingProperties";
import { MissingPropertiesConfirm } from "./MissingPropertiesConfirm";

export type PresetShowDialogProps<T> = {
  preset: Preset<T>;
  previewEntries: PresetPreviewEntries<T>;
  onApply: (preset: Preset<T>) => void;
  hideDate?: boolean;
  /** Properties the preset lacks; applying them asks for confirmation first. */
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
  const [confirmingMissing, setConfirmingMissing] = useState(false);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    setConfirmingMissing(false);
  };

  const apply = () => {
    handleOpenChange(false);
    onApply(preset);
  };

  const handleApply = () => {
    if (missingProperties.length > 0 && !confirmingMissing) {
      setConfirmingMissing(true);
      return;
    }
    apply();
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <TouchButton variant="outline" icon="lu:Eye" className="w-max">
          Show
        </TouchButton>
      </DialogTrigger>

      <DialogContent>
        {confirmingMissing ? (
          <MissingPropertiesConfirm
            presetName={preset.name}
            missingProperties={missingProperties}
            onCancel={() => setConfirmingMissing(false)}
            onConfirm={apply}
          />
        ) : (
          <>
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

            <div className="flex flex-col gap-6 text-sm">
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
                onClick={() => handleOpenChange(false)}
              >
                Abort
              </TouchButton>

              <TouchButton
                className="h-21 flex-1 flex-shrink-0"
                onClick={handleApply}
                icon="lu:HardDriveDownload"
              >
                Apply to Machine
              </TouchButton>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
