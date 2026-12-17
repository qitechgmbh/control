export const PRESETS_READ = "presets:read";
export const PRESETS_WRITE = "presets:write";
/** Main -> renderer: presets.json was changed on disk. */
export const PRESETS_CHANGED = "presets:changed";

export type PresetsReadResult =
  | { status: "ok"; content: string; source: "main" | "backup" }
  /** `setAside`: names the unreadable files were renamed to, if there were any. */
  | { status: "missing"; setAside: string[] }
  | { status: "error"; error: string };

export type PresetsWriteResult =
  | { status: "ok" }
  | { status: "error"; error: string };
