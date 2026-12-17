import { describe, expect, it } from "vitest";
import {
  type GenerationFiles,
  parseGenerations,
} from "@/helpers/ipc/nixos/generations";

const COMMIT = "d1a249195d7879f0d8e7b48b770fb73fa5b0a27f";
const NIXOS_VERSION = "26.11.20261203.dd3cfca";

function entry(generation: number, overrides = {}) {
  return {
    generation,
    date: "2026-12-14 13:26:22",
    nixosVersion: NIXOS_VERSION,
    kernelVersion: "6.18.66",
    configurationRevision: "Unknown",
    specialisations: [],
    current: false,
    ...overrides,
  };
}

function setEnvironment(name: string, commit = COMMIT) {
  return [
    "export __NIXOS_SET_ENVIRONMENT_DONE=1",
    'export QITECH_OS="true"',
    `export QITECH_OS_GIT_ABBREVIATION="${name}"`,
    `export QITECH_OS_GIT_COMMIT="${commit}"`,
    "",
  ].join("\n");
}

async function parseOne(files: GenerationFiles, overrides = {}) {
  const json = JSON.stringify([entry(4, overrides)]);
  return (await parseGenerations(json, async () => files))[0];
}

describe("parseGenerations", () => {
  it("sorts newest first and reads each generation's own files", async () => {
    const json = JSON.stringify([
      entry(9),
      entry(10, { current: true }),
      entry(2),
    ]);
    const generations = await parseGenerations(json, async (path) => ({
      setEnvironment: setEnvironment(path),
    }));
    expect(generations.map((g) => [g.id, g.current, g.name])).toEqual([
      ["10", true, "/nix/var/nix/profiles/system-10-link"],
      ["9", false, "/nix/var/nix/profiles/system-9-link"],
      ["2", false, "/nix/var/nix/profiles/system-2-link"],
    ]);
  });

  it.each([
    ["claude/cold-boot-op-ramp", "branch"],
    ["1863-inverter-overload-message", "branch"],
    ["4.0.2", "tag"],
    ["4.0.0-rc1", "tag"],
    ["d1a24919", "commit"],
    ["deadbeef", "branch"],
  ])("recognises %s as a %s", async (name, gitKind) => {
    expect(
      await parseOne({ setEnvironment: setEnvironment(name) }),
    ).toMatchObject({ name, gitKind, gitCommit: COMMIT });
  });

  it("falls back to the label", async () => {
    expect(await parseOne({ label: `my_branch_${COMMIT}\n` })).toMatchObject({
      name: "my_branch",
      gitKind: "branch",
      gitCommit: COMMIT,
    });
  });

  it.each([
    ["files are missing", {}],
    [
      "it was built without git info",
      { setEnvironment: setEnvironment("", ""), label: "_" },
    ],
  ])("shows the NixOS version when %s", async (_, files) => {
    const generation = await parseOne(files);
    expect(generation.name).toBe(NIXOS_VERSION);
    expect(generation.gitKind).toBeUndefined();
  });

  it("keeps the kernel version unless it is unknown", async () => {
    expect((await parseOne({})).kernelVersion).toBe("6.18.66");
    expect(
      (await parseOne({}, { kernelVersion: "Unknown" })).kernelVersion,
    ).toBeUndefined();
  });
});
