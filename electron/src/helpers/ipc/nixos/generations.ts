import { SEMVER_RE } from "../update/semver";
import type { NixOSGeneration } from "./nixos-context";

// One entry of `nixos-rebuild list-generations --json`.
type GenerationJson = {
  generation: number;
  date: string;
  nixosVersion: string;
  kernelVersion: string;
  current: boolean;
};

// Files inside a generation that tell which QiTech Control version it contains.
export type GenerationFiles = {
  setEnvironment?: string; // etc/set-environment
  label?: string; // nixos-version, holds system.nixos.label
};

type GitInfo = Pick<NixOSGeneration, "name" | "gitKind" | "gitCommit">;

export function generationPath(id: string): string {
  return `/nix/var/nix/profiles/system-${id}-link`;
}

// Newest generation first.
export async function parseGenerations(
  json: string,
  readFiles: (path: string) => Promise<GenerationFiles>,
): Promise<NixOSGeneration[]> {
  const entries: GenerationJson[] = JSON.parse(json);
  const generations = await Promise.all(
    entries.map(async (entry) => {
      const id = String(entry.generation);
      const path = generationPath(id);
      const gitInfo = parseGitInfo(await readFiles(path));
      return {
        id,
        version: entry.nixosVersion,
        current: entry.current,
        date: entry.date,
        path,
        kernelVersion:
          entry.kernelVersion === "Unknown" ? undefined : entry.kernelVersion,
        ...(gitInfo ?? { name: entry.nixosVersion }),
      };
    }),
  );
  return generations.sort((a, b) => Number(b.id) - Number(a.id));
}

function parseGitInfo(files: GenerationFiles): GitInfo | undefined {
  const name = readExport(files.setEnvironment, "QITECH_OS_GIT_ABBREVIATION");
  const commit = readExport(files.setEnvironment, "QITECH_OS_GIT_COMMIT");
  if (name) return toGitInfo(name, commit);

  // The label is "<name>_<commit>", but the name lost characters such as "/".
  const label = /^(.+)_([0-9a-f]{40})$/.exec(files.label?.trim() ?? "");
  return label ? toGitInfo(label[1], label[2]) : undefined;
}

function toGitInfo(name: string, gitCommit: string | undefined): GitInfo {
  return { name, gitCommit, gitKind: gitKindOf(name, gitCommit) };
}

// nixos-install.sh only stores the name, so the kind is derived from it.
function gitKindOf(
  name: string,
  commit: string | undefined,
): NixOSGeneration["gitKind"] {
  if (SEMVER_RE.test(name)) return "tag";
  if (/^[0-9a-f]{7,40}$/.test(name) && commit?.startsWith(name)) {
    return "commit";
  }
  return "branch";
}

function readExport(
  script: string | undefined,
  variable: string,
): string | undefined {
  const match = new RegExp(`^export ${variable}="(.*)"$`, "m").exec(
    script ?? "",
  );
  return match?.[1] || undefined;
}
