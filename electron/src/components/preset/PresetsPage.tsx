import React, { useEffect } from "react";
import { ControlGrid } from "@/control/ControlGrid";
import { Page } from "@/components/layout/Page";
import { usePresets, UsePresetsParams } from "@/lib/preset/usePresets";
import {
  reloadPresets,
  showStartupNotices,
  usePresetStore,
} from "@/lib/preset/presetStore";
import { Preset } from "@/lib/preset/preset";
import { PresetCard } from "./PresetCard";
import { PresetPreviewEntries } from "./PresetPreviewTable";
import { NewPresetDialog } from "./NewPresetDialog";
import { JsonFileInput } from "../inputs/FileInput";
import { ExportResultDialog } from "@/components/feedback/ExportResultDialog";
import { saveFile } from "@/helpers/file_export_helpers";
import { useExportDialog } from "@/hooks/useExportDialog";
import {
  fillMissingProperties,
  findMissingProperties,
} from "@/lib/preset/missingProperties";

type PresetsPageProps<T> = UsePresetsParams<T> & {
  applyPreset: (preset: Preset<T>) => void;
  previewEntries: PresetPreviewEntries<T>;
};

export function PresetsPage<T>({
  applyPreset,
  machine_identification,
  currentState,
  schemas,
  schemaVersion,
  previewEntries,
  defaultState,
}: PresetsPageProps<T>) {
  const presets = usePresets<T>({
    machine_identification,
    currentState,
    schemas,
    schemaVersion,
    defaultState,
  });

  const { notifyResult, dialogProps } = useExportDialog();

  const hydrated = usePresetStore((store) => store.hydrated);

  useEffect(() => {
    if (!hydrated) {
      return;
    }
    showStartupNotices();
    // Fallback to the file watcher: always show what is on disk when opened.
    void reloadPresets();
  }, [hydrated]);

  // Missing values are taken from the "Machine Defaults" preset.
  const machineDefaults = presets.defaultPreset?.data;

  const missingPropertiesOf = (preset: Preset<T>) =>
    findMissingProperties(preset.data, currentState, machineDefaults);

  // Properties the preset lacks (e.g. added in a newer version) are applied
  // with the machine defaults; the user confirmed this in the show dialog.
  // The filled-in values are saved so the preset is complete from now on.
  const handleApplyPreset = (preset: Preset<T>) => {
    const data = fillMissingProperties(preset.data, machineDefaults);

    if (missingPropertiesOf(preset).length > 0) {
      presets.replaceData(preset, data);
    }

    applyPreset({ ...preset, data });
  };

  const handleOverwritePreset = (preset: Preset<T>) => {
    const msg = `Are you sure you want to overwrite the preset "${preset.name}" with the current settings? This cannot be undone.`;

    if (!confirm(msg)) {
      return;
    }

    presets.updateFromCurrentState(preset);
  };

  const handleDeletePreset = (preset: Preset<T>) => {
    const msg = `Are you sure you want to delete the preset "${preset.name}"? This cannot be undone.`;

    if (!confirm(msg)) {
      return;
    }

    presets.remove(preset);
  };

  const handleExport = async (preset: Preset<T>) => {
    const data = { ...preset, id: undefined };
    const filename = `${preset.name}.preset.json`;
    const result = await saveFile({
      suggestedName: filename,
      filters: [{ name: "Preset Files", extensions: ["json"] }],
      content: JSON.stringify(data, null, 2),
      encoding: "utf8",
    });
    notifyResult(result);
  };

  return (
    <Page>
      <ControlGrid columns={2}>
        <NewPresetDialog
          previewEntries={previewEntries}
          onSave={presets.createFromCurrentState}
          currentState={currentState}
        />
        <JsonFileInput onJson={presets.import} icon="lu:Upload">
          Import Preset from File
        </JsonFileInput>
        {presets.get().map((preset) => {
          const isLatest = presets.isLatest(preset);
          return (
            <PresetCard
              key={preset.id}
              preset={preset}
              onOverwrite={handleOverwritePreset}
              onApply={handleApplyPreset}
              onDelete={handleDeletePreset}
              onExport={isLatest ? undefined : handleExport}
              missingProperties={missingPropertiesOf(preset)}
              previewEntries={previewEntries}
              isReadOnly={isLatest}
              isActive={presets.isActive(preset)}
            />
          );
        })}
        {presets.defaultPreset !== undefined && (
          <PresetCard
            preset={presets.defaultPreset}
            onOverwrite={handleOverwritePreset}
            onApply={handleApplyPreset}
            onDelete={handleDeletePreset}
            previewEntries={previewEntries}
            isReadOnly
            hideDate
            isActive={presets.isActive(presets.defaultPreset)}
          />
        )}
      </ControlGrid>
      <ExportResultDialog {...dialogProps} />
    </Page>
  );
}
