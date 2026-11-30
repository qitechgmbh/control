import { app, netLog } from "electron";
import fs from "fs";
import path from "path";

/**
 * Chromium's network log of the first moments after start, to diagnose a slow first
 * connection to the backend. Exported next to the journal by "Export logs".
 */
const DURATION_MS = 90_000;
const MAX_FILE_SIZE = 20 * 1024 * 1024;

export function startupNetLogPath(): string {
  return path.join(app.getPath("userData"), "netlog-startup.json");
}

/** Starts the log; call after `app` is ready, before the window loads. */
export async function startStartupNetLog(): Promise<void> {
  try {
    await netLog.startLogging(startupNetLogPath(), {
      captureMode: "everything",
      maxFileSize: MAX_FILE_SIZE,
    });
    console.log(`[startup] network log: ${startupNetLogPath()}`);
    setTimeout(() => void stopStartupNetLog(), DURATION_MS);
  } catch (error) {
    console.error("Failed to start the startup network log:", error);
  }
}

async function stopStartupNetLog(): Promise<void> {
  if (netLog.currentlyLogging) {
    await netLog.stopLogging();
  }
}

/** Copies the log (stopped first, so the file is complete) to `dest`; false if none. */
export async function copyStartupNetLog(dest: string): Promise<boolean> {
  await stopStartupNetLog();
  const src = startupNetLogPath();
  if (!fs.existsSync(src)) return false;
  await fs.promises.copyFile(src, dest);
  return true;
}
