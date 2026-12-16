import { BrowserWindow, ipcMain, dialog } from "electron";
import { spawn, exec } from "child_process";
import {
  TROUBLESHOOT_REBOOT_HMI,
  TROUBLESHOOT_RESTART_BACKEND,
  TROUBLESHOOT_RESTART_BACKEND_INTO_PREOP,
  TROUBLESHOOT_EXPORT_LOGS,
  TROUBLESHOOT_GET_ETHERCAT_ENABLED,
  TROUBLESHOOT_SET_ETHERCAT_ENABLED,
} from "./troubleshoot-channels";
import { getRemovableVolumeRoot } from "../export/removable-media";
import { SaveFileResult } from "../export/export-channels";
import { environmentInfo } from "../environment/environment-listeners";
import {
  collectDiagnosticBundle,
  resolvePreferredExportPath,
} from "./diagnostic-bundle";

import fs from "fs";

export function addTroubleshootEventListeners(mainWindow: BrowserWindow) {
  ipcMain.handle(TROUBLESHOOT_REBOOT_HMI, async () => {
    try {
      spawn("sudo", ["-n", "reboot"], { shell: false, stdio: "ignore" });
      return { success: true };
    } catch (error) {
      console.error("Failed to reboot HMI:", error);
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  ipcMain.handle(TROUBLESHOOT_RESTART_BACKEND_INTO_PREOP, async () => {
    try {
      const process = spawn(
        "sudo",
        [
          "-n",
          "bash",
          "-c",
          "systemctl set-environment QITECH_MODE=preop && systemctl restart qitech-control-server",
        ],
        { shell: false, stdio: "ignore" },
      );

      return new Promise<{ success: boolean; error?: string }>((resolve) => {
        process.on("close", (code) => {
          if (code === 0) resolve({ success: true });
          else
            resolve({
              success: false,
              error: `Process exited with code ${code}`,
            });
        });
        process.on("error", (error) =>
          resolve({ success: false, error: error.message }),
        );
      });
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  ipcMain.handle(TROUBLESHOOT_RESTART_BACKEND, async () => {
    try {
      const process = spawn(
        "sudo",
        [
          "-n",
          "bash",
          "-c",
          "systemctl unset-environment QITECH_MODE && systemctl restart qitech-control-server",
        ],
        { shell: false, stdio: "ignore" },
      );

      return new Promise<{ success: boolean; error?: string }>((resolve) => {
        process.on("close", (code) => {
          if (code === 0) resolve({ success: true });
          else
            resolve({
              success: false,
              error: `Process exited with code ${code}`,
            });
        });
        process.on("error", (error) =>
          resolve({ success: false, error: error.message }),
        );
      });
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  // The backend treats anything but ETHERCAT_ENABLED=false as enabled
  ipcMain.handle(TROUBLESHOOT_GET_ETHERCAT_ENABLED, async () => {
    return new Promise<{ success: boolean; enabled?: boolean; error?: string }>(
      (resolve) => {
        exec("systemctl show-environment", (error, stdout) => {
          if (error) {
            resolve({ success: false, error: error.message });
            return;
          }
          const disabled = stdout
            .split("\n")
            .some((line) => line.trim() === "ETHERCAT_ENABLED=false");
          resolve({ success: true, enabled: !disabled });
        });
      },
    );
  });

  ipcMain.handle(
    TROUBLESHOOT_SET_ETHERCAT_ENABLED,
    async (_event, enabled: boolean) => {
      try {
        const value = enabled ? "true" : "false";
        const process = spawn(
          "sudo",
          [
            "-n",
            "bash",
            "-c",
            `systemctl set-environment ETHERCAT_ENABLED=${value} && systemctl restart qitech-control-server`,
          ],
          { shell: false, stdio: "ignore" },
        );

        return new Promise<{ success: boolean; error?: string }>((resolve) => {
          process.on("close", (code) => {
            if (code === 0) resolve({ success: true });
            else
              resolve({
                success: false,
                error: `Process exited with code ${code}`,
              });
          });
          process.on("error", (error) =>
            resolve({ success: false, error: error.message }),
          );
        });
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  );

  ipcMain.handle(
    TROUBLESHOOT_EXPORT_LOGS,
    async (_event, uiSnapshot?: string): Promise<SaveFileResult> => {
      try {
        const defaultPath = resolvePreferredExportPath(new Date());

        const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
          title: "Export Diagnostic Bundle",
          defaultPath,
          filters: [{ name: "Log Files", extensions: ["log"] }],
        });

        if (canceled || !filePath) {
          return { success: false, error: "Export cancelled by user" };
        }

        const collectedAt = new Date();
        const bundle = await collectDiagnosticBundle({
          uiSnapshot,
          now: collectedAt,
          environmentInfo,
        });

        const handle = await fs.promises.open(filePath, "w");
        try {
          await handle.writeFile(bundle, "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }

        const mountPath = getRemovableVolumeRoot(filePath);
        return {
          success: true,
          filePath,
          isRemovable: mountPath !== null,
          mountPath: mountPath ?? undefined,
        };
      } catch (error) {
        console.error("Failed to export logs: ", error);
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  );
}
