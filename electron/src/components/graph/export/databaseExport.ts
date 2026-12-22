import type { MachineIdentificationUnique } from "@/machines/types";
import { getMachineProperties } from "@/machines/properties";
import { fetchHistory, niceBucketMs } from "@/lib/history";
import { fetchMarkers } from "@/lib/markers";
import {
  choosePath,
  downloadToFile,
  type SaveFileResult,
} from "@/helpers/file_export_helpers";
import type { ViewRange } from "../types";
import type { ExcelReport, ExcelSeries } from "./excelWorkbook";
import {
  combineResults,
  downloadMachineTable,
  EXCEL_MAX_ROWS,
  EXTENSION,
  fileTimestamp,
  measuredPoints,
  timezone,
  writeExcelReport,
  type ExportFormat,
  type MachineColumns,
} from "./historyExport";

const API = "http://localhost:3001/api/v1/database";

/** What the database holds for one machine in a range (`export/database.rs`). */
type MachineContents = {
  machine_identification_unique: MachineIdentificationUnique;
  measurements: string[];
  targets: string[];
};

/** The tables exported row by row, and their file names. */
const TABLES: { table: string; file: string }[] = [
  { table: "journal", file: "system_journal" },
  { table: "events", file: "machine_events" },
  { table: "markers", file: "markers" },
  { table: "config_records", file: "config_changes" },
  { table: "state_records", file: "state_changes" },
];

export type DatabaseExportOptions = {
  formats: ExportFormat[];
  range: ViewRange;
  /** Bucket width of the CSV/Parquet machine tables; 0 exports every raw sample. */
  bucketMs: number;
};

async function fetchContents(range: ViewRange): Promise<MachineContents[]> {
  const response = await fetch(`${API}/contents`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      from: Math.floor(range.min),
      to: Math.ceil(range.max),
    }),
  });
  const json = await response.json();
  if (!response.ok) throw new Error(json?.error ?? `HTTP ${response.status}`);
  return json;
}

/** `Extruder V3 #2`, or the raw ids for machines the UI doesn't know. */
function machineTitle(machine: MachineIdentificationUnique): string {
  const { vendor, machine: id } = machine.machine_identification;
  const properties = getMachineProperties(machine.machine_identification);
  const name = properties
    ? `${properties.name} ${properties.version}`
    : `Machine ${vendor}-${id}`;
  return `${name} #${machine.serial}`;
}

/** `extruder3_2`: the UI slug and the serial. */
function machineFileName(machine: MachineIdentificationUnique): string {
  const { vendor, machine: id } = machine.machine_identification;
  const properties = getMachineProperties(machine.machine_identification);
  return `${properties?.slug ?? `machine_${vendor}_${id}`}_${machine.serial}`;
}

function columnsOf(contents: MachineContents): MachineColumns {
  const column = (name: string) => ({ name, scale: 1 });
  return {
    machine: contents.machine_identification_unique,
    measurements: contents.measurements.map(column),
    targets: contents.targets.map(column),
  };
}

/** Every measurement and target of a machine as an Excel report, one sheet per path. */
async function machineReport(
  contents: MachineContents,
  range: ViewRange,
): Promise<ExcelReport> {
  const machine = contents.machine_identification_unique;
  const title = machineTitle(machine);
  const bucketMs = niceBucketMs(range.max - range.min, EXCEL_MAX_ROWS);
  const [history, markers] = await Promise.all([
    fetchHistory({
      machine,
      measurements: contents.measurements,
      targets: contents.targets,
      from: range.min,
      to: range.max,
      bucketMs,
    }),
    fetchMarkers(machine).catch(() => []),
  ]);

  const series: ExcelSeries[] = [];
  for (const path of contents.measurements) {
    const measured = history.measurements[path];
    if (!measured) continue;
    series.push({
      graphTitle: title,
      title: path,
      unit: "",
      ...measuredPoints(measured, 1, history.bucket_ms),
    });
  }
  for (const path of contents.targets) {
    const steps = history.targets[path];
    if (!steps?.t.length) continue;
    series.push({ graphTitle: title, title: path, unit: "", points: steps });
  }
  return { title, range, bucketMs: history.bucket_ms, series, markers };
}

/** One of `TABLES` row by row into `filePath`. */
async function downloadTable(
  table: string,
  format: "csv" | "parquet",
  range: ViewRange,
  filePath: string,
): Promise<SaveFileResult> {
  const result = await downloadToFile({
    filePath,
    url: `${API}/export`,
    body: {
      table,
      from: Math.floor(range.min),
      to: Math.ceil(range.max),
      format,
      timezone: timezone(),
    },
  });
  return result.success
    ? result
    : { ...result, error: `${table}: ${result.error}` };
}

/**
 * Exports everything the database holds for `range` into a new folder: per machine one
 * file per selected format (like a graph page export, with every value of the machine),
 * plus the system journal, events, markers and config/state changes as tables (CSV
 * and/or Parquet; CSV when only Excel is selected).
 */
export async function runDatabaseExport(
  options: DatabaseExportOptions,
  onProgress: (text: string) => void,
): Promise<SaveFileResult> {
  if (options.formats.length === 0) {
    return { success: false, error: "No file type selected" };
  }
  const chosen = await choosePath({
    suggestedName: `database_export_${fileTimestamp()}`,
  });
  if (chosen.canceled) {
    return { success: false, error: "Export cancelled by user" };
  }
  const folder = chosen.filePath.replace(EXTENSION, "");

  const results: SaveFileResult[] = [];
  let machines: MachineContents[] = [];
  try {
    machines = await fetchContents(options.range);
  } catch (error) {
    results.push({
      success: false,
      error: `Machines: ${error instanceof Error ? error.message : String(error)}`,
    });
  }

  for (const [i, contents] of machines.entries()) {
    const machine = contents.machine_identification_unique;
    onProgress(`${machineTitle(machine)} (${i + 1} of ${machines.length})`);
    const base = `${folder}/${machineFileName(machine)}`;
    for (const format of options.formats) {
      results.push(
        format === "xlsx"
          ? await writeExcelReport(
              () => machineReport(contents, options.range),
              `${base}.xlsx`,
            )
          : await downloadMachineTable(
              format,
              columnsOf(contents),
              options.range,
              options.bucketMs,
              `${base}.${format}`,
            ),
      );
    }
  }

  const tableFormats = options.formats.filter(
    (f): f is "csv" | "parquet" => f !== "xlsx",
  );
  for (const { table, file } of TABLES) {
    onProgress(file.replace(/_/g, " "));
    for (const format of tableFormats.length
      ? tableFormats
      : ["csv" as const]) {
      results.push(
        await downloadTable(
          table,
          format,
          options.range,
          `${folder}/${file}.${format}`,
        ),
      );
    }
  }

  return combineResults(results);
}
