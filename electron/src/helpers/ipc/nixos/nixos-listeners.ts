import { ipcMain } from "electron";
import { spawn } from "child_process";
import { readFile } from "fs/promises";
import {
  NIXOS_LIST_GENERATIONS,
  NIXOS_SET_GENERATION,
  NIXOS_DELETE_GENERATION,
  NIXOS_DELETE_ALL_OLD_GENERATIONS,
  NIXOS_IS_AVAILABLE,
} from "./nixos-channels";
import { NixOSGeneration } from "./nixos-context";
import { GenerationFiles, parseGenerations } from "./generations";

export function addNixOSEventListeners() {
  ipcMain.handle(NIXOS_IS_AVAILABLE, () => {
    return new Promise((resolve) => {
      const process = spawn("nix", ["--version"]);
      process.on("exit", (code) => resolve(code === 0));
      process.on("error", (error) => {
        console.warn("NixOS is not available:", error);
        resolve(false);
      });
    });
  });

  ipcMain.handle(NIXOS_LIST_GENERATIONS, async () => {
    try {
      return await listNixOSGenerations();
    } catch (error) {
      console.error("Failed to list NixOS generations:", error);
      throw error;
    }
  });

  ipcMain.handle(NIXOS_SET_GENERATION, async (_, generationId: string) => {
    try {
      return await setNixOSGeneration(generationId);
    } catch (error) {
      console.error("Failed to set NixOS generation:", error);
      throw error;
    }
  });

  ipcMain.handle(NIXOS_DELETE_GENERATION, async (_, generationId: string) => {
    try {
      return await deleteNixOSGeneration(generationId);
    } catch (error) {
      console.error("Failed to delete NixOS generation:", error);
      throw error;
    }
  });
  ipcMain.handle(NIXOS_DELETE_ALL_OLD_GENERATIONS, async () => {
    try {
      return await deleteAllOldNixOSGeneration();
    } catch (error) {
      console.error("Failed to delete all NixOS generations:", error);
      throw error;
    }
  });
}

async function listNixOSGenerations(): Promise<NixOSGeneration[]> {
  return new Promise((resolve, reject) => {
    // List all generations using nixos-rebuild
    const process = spawn("sudo", [
      "nixos-rebuild",
      "list-generations",
      "--json",
    ]);

    let stdout = "";
    let stderr = "";

    process.stdout?.on("data", (data) => {
      stdout += data.toString();
    });

    process.stderr?.on("data", (data) => {
      stderr += data.toString();
    });

    process.on("close", (code) => {
      if (code === 0) {
        parseGenerations(stdout, readGenerationFiles).then(resolve, reject);
      } else {
        reject(new Error(stderr || `Process exited with code ${code}`));
      }
    });

    process.on("error", reject);
  });
}

async function readGenerationFiles(path: string): Promise<GenerationFiles> {
  const read = (file: string) =>
    readFile(`${path}/${file}`, "utf8").catch(() => undefined);
  const [setEnvironment, label] = await Promise.all([
    read("etc/set-environment"),
    read("nixos-version"),
  ]);
  return { setEnvironment, label };
}

async function setNixOSGeneration(generationId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // Switch to the specified generation using nixos-rebuild
    // Set the generation to be used at next boot, then reboot immediately
    const process = spawn("sudo", [
      "sh",
      "-c",
      `nix-env --switch-generation ${generationId} -p /nix/var/nix/profiles/system && /nix/var/nix/profiles/system/bin/switch-to-configuration boot && reboot`,
    ]);

    let stderr = "";
    let stdout = "";

    process.stdout?.on("data", (data) => {
      stdout += data.toString();
    });

    process.stderr?.on("data", (data) => {
      stderr += data.toString();
    });

    process.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(stderr || stdout || `Process exited with code ${code}`),
        );
      }
    });

    process.on("error", reject);
  });
}

async function deleteNixOSGeneration(generationId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // Delete the specified generation using nix-env and update bootloader
    // This is the proper NixOS way to delete specific generations
    const process = spawn("sudo", [
      "sh",
      "-c",
      `nix-env --delete-generations ${generationId} -p /nix/var/nix/profiles/system && nix store gc && /nix/var/nix/profiles/system/bin/switch-to-configuration boot`,
    ]);

    let stderr = "";
    let stdout = "";

    process.stdout?.on("data", (data) => {
      stdout += data.toString();
    });

    process.stderr?.on("data", (data) => {
      stderr += data.toString();
    });

    process.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(stderr || stdout || `Process exited with code ${code}`),
        );
      }
    });

    process.on("error", reject);
  });
}

async function deleteAllOldNixOSGeneration(): Promise<void> {
  return new Promise((resolve, reject) => {
    const process = spawn("sudo", [
      "sh",
      "-c",
      `nix-collect-garbage --delete-old`,
    ]);

    let stderr = "";
    let stdout = "";

    process.stdout?.on("data", (data) => {
      stdout += data.toString();
    });

    process.stderr?.on("data", (data) => {
      stderr += data.toString();
    });

    process.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(stderr || stdout || `Process exited with code ${code}`),
        );
      }
    });

    process.on("error", reject);
  });
}
