import React from "react";
import { TouchButton } from "@/components/touch/TouchButton";
import {
  ExportOptionsDialog,
  HOUR,
  type RangePreset,
} from "@/components/export/ExportOptionsDialog";
import type { GraphSync } from "../useGraphSync";

const CURRENT_VIEW = "Current view";

const RANGE_PRESETS: RangePreset[] = [
  { label: CURRENT_VIEW, span: null },
  { label: "Last hour", span: HOUR },
  { label: "Last 8 h", span: 8 * HOUR },
  { label: "Last 24 h", span: 24 * HOUR },
  { label: "Last 7 days", span: 7 * 24 * HOUR },
];

/**
 * The graph page's "Export" button: the export dialog, defaulting to the range the
 * graphs show.
 */
export function ExportButton({ syncHook }: { syncHook: GraphSync }) {
  return (
    <ExportOptionsDialog
      description="Data is read from the machine database for the chosen range."
      presets={RANGE_PRESETS}
      defaultPreset={CURRENT_VIEW}
      defaultRange={() => {
        const now = Date.now();
        return syncHook.exportRange() ?? { min: now - HOUR, max: now };
      }}
      onExport={async (choice) => (await syncHook.runExport(choice)).success}
      trigger={(open) => (
        <TouchButton
          onClick={open}
          variant="outline"
          className="h-auto bg-green-600 px-3 py-3 text-base font-medium text-white hover:bg-green-700"
        >
          Export
        </TouchButton>
      )}
    />
  );
}
