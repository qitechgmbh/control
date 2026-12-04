import { describe, expect, it } from "vitest";
import {
  collectDiagnosticBundle,
  formatDiagnosticFilename,
  resolvePreferredExportPath,
  sanitizeGitUrl,
  sanitizeSensitiveText,
} from "@/helpers/ipc/troubleshoot/diagnostic-bundle";

describe("diagnostic-bundle", () => {
  it("formats local timestamped diagnostic bundle filenames", () => {
    const dt = new Date(2026, 11, 2, 9, 5, 7);
    expect(formatDiagnosticFilename(dt)).toBe(
      "qitech_diagnostics_2026-12-02_09-05-07.log",
    );
  });

  it("prefers a mounted writable USB drive under /run/media/qitech on Linux", () => {
    const dt = new Date(2026, 11, 2, 14, 30, 0);
    const tree: Record<string, string[]> = {
      "/run/media/qitech": ["QITECH_USB"],
    };

    const resolved = resolvePreferredExportPath(dt, {
      platform: "linux",
      username: "qitech",
      readdirSync: (dir) => tree[dir] ?? [],
      statSync: (target) => ({
        isDirectory: () => target === "/run/media/qitech/QITECH_USB",
      }),
      accessSync: () => undefined,
      readProcMounts: () =>
        "/dev/sda1 /run/media/qitech/QITECH_USB vfat rw,nosuid,nodev 0 0\n",
    });

    expect(resolved).toBe(
      "/run/media/qitech/QITECH_USB/qitech_diagnostics_2026-12-02_14-30-00.log",
    );
  });

  it("ignores stale unmounted directories under /run/media when not in /proc/mounts", () => {
    const dt = new Date(2026, 11, 2, 14, 30, 0);
    const tree: Record<string, string[]> = {
      "/run/media/qitech": ["STALE_DIR"],
    };

    const resolved = resolvePreferredExportPath(dt, {
      platform: "linux",
      username: "qitech",
      readdirSync: (dir) => tree[dir] ?? [],
      statSync: () => ({ isDirectory: () => true }),
      accessSync: () => undefined,
      readProcMounts: () => "/dev/nvme0n1p2 / ext4 rw,relatime 0 0\n",
    });

    expect(resolved).toBe("qitech_diagnostics_2026-12-02_14-30-00.log");
  });

  it("falls back to bare filename when no writable USB drive is mounted", () => {
    const dt = new Date(2026, 11, 2, 14, 30, 0);
    const resolved = resolvePreferredExportPath(dt, {
      platform: "linux",
      username: "qitech",
      readdirSync: () => [],
      statSync: () => ({ isDirectory: () => false }),
      accessSync: () => {
        throw new Error("EACCES");
      },
      readProcMounts: () => "",
    });

    expect(resolved).toBe("qitech_diagnostics_2026-12-02_14-30-00.log");
  });

  it("sanitizes credentials in git URLs, env lines, and systemctl show Environment=", () => {
    expect(
      sanitizeGitUrl("https://ghp_secret123@github.com/qitech/control"),
    ).toBe("https://github.com/qitech/control");

    const raw = [
      "ETHERCAT_ENABLED=true",
      "KEYMAP=de",
      "BYPASS=0",
      "GITHUB_TOKEN=ghp_supersecret",
      "QITECH_OS_GIT_URL=https://user:pass@github.com/qitechgmbh/control.git",
      "API_KEY=12345",
      "APIKEY=rawapikey",
      "DB_PASS=dbsecret",
      "MY_SIGNING_KEY=signsecret",
      "SERVICE_CREDENTIAL=credsecret",
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload",
      'Environment=FOO=1 SECRET_TOKEN=xyz "API_KEY=abc def" BAR=2',
    ].join("\n");

    const clean = sanitizeSensitiveText(raw);
    expect(clean).toContain("ETHERCAT_ENABLED=true");
    expect(clean).toContain("KEYMAP=de");
    expect(clean).toContain("BYPASS=0");
    expect(clean).toContain("GITHUB_TOKEN=<REDACTED>");
    expect(clean).toContain(
      "QITECH_OS_GIT_URL=https://github.com/qitechgmbh/control.git",
    );
    expect(clean).toContain("API_KEY=<REDACTED>");
    expect(clean).toContain("APIKEY=<REDACTED>");
    expect(clean).toContain("DB_PASS=<REDACTED>");
    expect(clean).toContain("MY_SIGNING_KEY=<REDACTED>");
    expect(clean).toContain("SERVICE_CREDENTIAL=<REDACTED>");
    expect(clean).toContain("Authorization: Bearer <REDACTED>");
    expect(clean).toContain(
      'Environment=FOO=1 SECRET_TOKEN=<REDACTED> "API_KEY=<REDACTED>" BAR=2',
    );
    expect(clean).not.toContain("ghp_supersecret");
    expect(clean).not.toContain("user:pass");
    expect(clean).not.toContain("rawapikey");
    expect(clean).not.toContain("dbsecret");
    expect(clean).not.toContain("signsecret");
    expect(clean).not.toContain("credsecret");
    expect(clean).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(clean).not.toContain("xyz");
    expect(clean).not.toContain("abc def");
  });

  it("assembles all diagnostic sections and falls back cleanly on command failures", async () => {
    const calls: string[] = [];
    const bundle = await collectDiagnosticBundle({
      now: new Date("2026-12-02T10:00:00.000Z"),
      platform: "linux",
      uiSnapshot: JSON.stringify({ ethercatState: { State: "Op" } }),
      environmentInfo: {
        qitechOs: true,
        qitechOsGitAbbreviation: "test-ethercat-robustness",
        qitechOsGitCommit: "abcdef123456",
        qitechOsGitUrl: "https://token@github.com/qitechgmbh/control.git",
      },
      listDir: (dir) => (dir === "/sys/class/net" ? ["lo", "enp2s0"] : []),
      readFile: (file) => {
        if (file === "/run/current-system/nixos-version") return "24.11.test";
        if (file === "/sys/fs/cgroup/cpuset.cpus.effective") return "0-3";
        if (file === "/sys/fs/cgroup/rt.slice/cpuset.cpus.effective")
          return "0-3";
        if (file === "/sys/fs/cgroup/system.slice/cpuset.cpus.effective")
          return "0-2";
        if (file === "/sys/fs/cgroup/user.slice/cpuset.cpus.effective")
          return "0-2";
        if (file === "/sys/class/net/enp2s0/operstate") return "up";
        if (file === "/sys/class/net/enp2s0/statistics/rx_crc_errors")
          return "3";
        return null;
      },
      runCommand: async (command, args) => {
        calls.push(`${command} ${args.join(" ")}`);
        if (
          command === "sudo" &&
          args[0] === "-n" &&
          args[1] === "journalctl" &&
          args.includes("-k")
        ) {
          return {
            ok: true,
            output: "2026-12-02T09:59:00 kernel: r8169 link up",
          };
        }
        if (
          command === "sudo" &&
          args[0] === "-n" &&
          args[1] === "journalctl" &&
          args.includes("-b")
        ) {
          return {
            ok: true,
            output:
              "2026-12-02T09:59:01 qitech-control-server: EtherCAT master reached all-OP",
          };
        }
        if (
          command === "sudo" &&
          args[0] === "-n" &&
          args[1] === "systemctl" &&
          args[2] === "show-environment"
        ) {
          return {
            ok: true,
            output: "ETHERCAT_ENABLED=true\nSECRET_TOKEN=leakme",
          };
        }
        if (command === "ethtool") {
          return { ok: false, output: "", error: "ENOENT" };
        }
        return { ok: true, output: `mock:${command}` };
      },
    });

    expect(bundle).toContain("SECTION 0: CONTROL VERSION & LIVE UI SNAPSHOT");
    expect(bundle).toContain("SECTION 1: HOST HARDWARE, OS, KERNEL & CPU");
    expect(bundle).toContain(
      "SECTION 2: NETWORK INTERFACES, LINK & NIC ERROR COUNTERS",
    );
    expect(bundle).toContain("SECTION 3: SERVICE STATUS & ENVIRONMENT");
    expect(bundle).toContain("SECTION 4: KERNEL LOGS");
    expect(bundle).toContain("SECTION 5: FULL BACKEND SERVICE LOGS");
    expect(bundle).toContain("SECTION 6: PREVIOUS BOOT BACKEND LOGS TAIL");
    expect(bundle).toContain("https://github.com/qitechgmbh/control.git");
    expect(bundle).not.toContain("token@");
    expect(bundle).toContain("SECRET_TOKEN=<REDACTED>");
    expect(bundle).not.toContain("leakme");
    expect(bundle).toContain("enp2s0: operstate=up");
    expect(bundle).toContain("rx_crc_errors=3");
    expect(bundle).toContain("/sys/fs/cgroup/cpuset.cpus.effective: 0-3");
    expect(bundle).toContain(
      "/sys/fs/cgroup/rt.slice/cpuset.cpus.effective: 0-3",
    );
    expect(bundle).toContain(
      "/sys/fs/cgroup/system.slice/cpuset.cpus.effective: 0-2",
    );
    expect(bundle).toContain(
      "/sys/fs/cgroup/user.slice/cpuset.cpus.effective: 0-2",
    );
    expect(bundle).toContain("--- ethtool enp2s0 ---");
    expect(bundle).toContain("--- ethtool --show-eee enp2s0 ---");
    expect(bundle).toContain("EtherCAT master reached all-OP");
    expect(
      calls.some((c) =>
        c.startsWith("sudo -n journalctl -u qitech-control-server -b"),
      ),
    ).toBe(true);
    expect(calls).toContain("ethtool enp2s0");
    expect(calls).toContain("ethtool --show-eee enp2s0");
  });
});
