import { describe, expect, it } from "vitest";
import {
  collectDiagnosticBundle,
  resolvePreferredExportPath,
  sanitizeGitUrl,
  sanitizeSensitiveText,
} from "@/helpers/ipc/troubleshoot/diagnostic-bundle";

describe("diagnostic-bundle", () => {
  const resolveWithMounts = (
    entries: string[],
    procMounts: string,
    writable = true,
  ) =>
    resolvePreferredExportPath(new Date(2026, 11, 2, 14, 30, 0), {
      platform: "linux",
      username: "qitech",
      readdirSync: (dir) => (dir === "/run/media/qitech" ? entries : []),
      statSync: () => ({ isDirectory: () => true }),
      accessSync: () => {
        if (!writable) throw new Error("EACCES");
      },
      readProcMounts: () => procMounts,
    });

  it("prefers a mounted writable USB drive, ignores stale unmounted dirs, and falls back", () => {
    expect(
      resolveWithMounts(
        ["QITECH_USB"],
        "/dev/sda1 /run/media/qitech/QITECH_USB vfat rw,nosuid,nodev 0 0\n",
      ),
    ).toBe(
      "/run/media/qitech/QITECH_USB/qitech_diagnostics_2026-12-02_14-30-00.log",
    );

    // Stale directory under /run/media/qitech not backed by /proc/mounts must be rejected.
    expect(
      resolveWithMounts(
        ["STALE_DIR"],
        "/dev/nvme0n1p2 / ext4 rw,relatime 0 0\n",
      ),
    ).toBe("qitech_diagnostics_2026-12-02_14-30-00.log");

    // Non-writable mount falls back to bare filename.
    expect(
      resolveWithMounts(
        ["QITECH_USB"],
        "/dev/sda1 /run/media/qitech/QITECH_USB vfat rw,nosuid,nodev 0 0\n",
        false,
      ),
    ).toBe("qitech_diagnostics_2026-12-02_14-30-00.log");

    // Non-empty USB stick mounted directly at /media/<label> must still be detected.
    expect(
      resolvePreferredExportPath(new Date(2026, 11, 2, 14, 30, 0), {
        platform: "linux",
        username: "qitech",
        readdirSync: (dir) => {
          if (dir === "/media") return ["USB_STICK"];
          if (dir === "/media/USB_STICK") return ["existing.log"];
          return [];
        },
        statSync: () => ({ isDirectory: () => true }),
        accessSync: () => {},
        readProcMounts: () => "/dev/sdb1 /media/USB_STICK vfat rw 0 0\n",
      }),
    ).toBe("/media/USB_STICK/qitech_diagnostics_2026-12-02_14-30-00.log");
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

  it.each([
    ['{"password":"hunter2"}', '{"password":<REDACTED>}'],
    ['  "apiKey": "hunter2",', '  "apiKey": <REDACTED>,'],
    ['msg \\"password\\":\\"hunter2\\" ok', 'msg \\"password\\":<REDACTED> ok'],
    ['Config { token: Some("hunter2"), port: 1 }', "port: 1 }"],
    ["password: hunter2", "password: <REDACTED>"],
    ["run --token hunter2 --verbose", "run --token <REDACTED> --verbose"],
    ["Authorization: Basic hunter2", "Authorization: Basic <REDACTED>"],
    ['{"Authorization":"Basic hunter2"}', '"Basic <REDACTED>"}'],
    ["wpa psk=hunter2 up", "wpa psk=<REDACTED> up"],
    ["https://user:p@hunter2@host/x", "https://host/x"],
    ["https://user:p/hunter2@host/x", "https://host/x"],
    ["api_token = hunter2 port = 1", "api_token = <REDACTED> port = 1"],
    ['password = "hunter2"', "password = <REDACTED>"],
    ['Config { password: Secret("hunter2") }', "password: <REDACTED>) }"],
    ["fetch ghp_hunter2hunter2hunter2 failed", "fetch <REDACTED> failed"],
    ["Environment=GITHUB_TOKEN=hunter2 A=1", "GITHUB_TOKEN=<REDACTED> A=1"],
  ])("redacts the secret in %s", (line, expected) => {
    const clean = sanitizeSensitiveText(line);
    expect(clean).toContain(expected);
    expect(clean).not.toContain("hunter2");
  });

  it.each([
    "authenticated=true author=x",
    "author: x",
    "api::token::store: loaded 3 entries",
    "http://localhost:3001/@scope/file",
    "Basic configuration loaded",
    "Environment=TOKEN_COUNT A = 1",
    '"tokens": [',
  ])("leaves %s unchanged", (line) => {
    expect(sanitizeSensitiveText(line)).toBe(line);
  });

  it.each(["a.", "TOKEN", "auth_", "://a:", "--token ", '"token":"\\'])(
    "handles a long line of repeated %s quickly",
    (chunk) => {
      const line = chunk.repeat(Math.ceil(100_000 / chunk.length));
      const startedAt = performance.now();
      sanitizeSensitiveText(line);
      expect(performance.now() - startedAt).toBeLessThan(1000);
    },
  );

  it("survives command failures, queries cross-boot journals with sudo fallback, and redacts secrets", async () => {
    const journalCalls: string[][] = [];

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
      readFile: () => null,
      runCommand: async (command, args) => {
        if (
          command === "sudo" &&
          args[1] === "systemctl" &&
          args[2] === "show-environment"
        ) {
          return {
            ok: true,
            output: "ETHERCAT_ENABLED=true\nSECRET_TOKEN=leakme",
          };
        }
        // Simulate sudo -n journalctl failing and falling back to direct journalctl.
        if (command === "journalctl") {
          journalCalls.push(args);
          if (args.includes("-t") && args.includes("qitech-nic-stats")) {
            return {
              ok: true,
              output:
                "2026-12-02T09:55:00+0000 [nic-stats] enp2s0: rx_crc_errors=3 API_KEY=nicsecret",
            };
          }
          return { ok: true, output: `ok:${args.join(" ")}` };
        }
        return { ok: false, output: "", error: "ENOENT" };
      },
    });

    expect(bundle).toContain("https://github.com/qitechgmbh/control.git");
    expect(bundle).not.toContain("token@");
    expect(bundle).toContain("SECRET_TOKEN=<REDACTED>");
    expect(bundle).not.toContain("leakme");
    expect(bundle).toContain("rx_crc_errors=3 API_KEY=<REDACTED>");
    expect(bundle).not.toContain("nicsecret");
    expect(bundle).toContain("--- ethtool enp2s0 ---");
    expect(bundle).toContain("SECTION 4: KERNEL LOGS ACROSS BOOTS");
    expect(bundle).toContain(
      "SECTION 5: FULL BACKEND SERVICE LOGS ACROSS BOOTS",
    );
    expect(bundle).toContain("SECTION 6: PREVIOUS BOOT LOGS TAIL (-b -1)");

    // journalctl -k implies the current boot, so section 4 must match on the transport.
    expect(
      journalCalls.some(
        (a) =>
          a.includes("_TRANSPORT=kernel") &&
          !a.includes("-k") &&
          !a.includes("-b"),
      ),
    ).toBe(true);
    expect(
      journalCalls.some(
        (a) =>
          a.includes("-u") &&
          a.includes("qitech-control-server") &&
          !a.includes("-b"),
      ),
    ).toBe(true);

    // Section 6 must still explicitly preserve -b -1 tails for both backend and kernel,
    // plus boot list and persisted NIC counter history.
    expect(
      journalCalls.some(
        (a) =>
          a.includes("-u") &&
          a.includes("qitech-control-server") &&
          a.includes("-b") &&
          a.includes("-1"),
      ),
    ).toBe(true);
    expect(
      journalCalls.some(
        (a) => a.includes("-k") && a.includes("-b") && a.includes("-1"),
      ),
    ).toBe(true);
    expect(journalCalls.some((a) => a.includes("--list-boots"))).toBe(true);
    expect(
      journalCalls.some(
        (a) => a.includes("-t") && a.includes("qitech-nic-stats"),
      ),
    ).toBe(true);
  });

  it("awaits async readFile and listDir providers cleanly", async () => {
    const bundle = await collectDiagnosticBundle({
      now: new Date("2026-12-02T10:00:00.000Z"),
      platform: "linux",
      listDir: async (dir) => (dir === "/sys/class/net" ? ["lo", "eth0"] : []),
      readFile: async (filePath) => {
        if (filePath === "/run/current-system/nixos-version") {
          return "26.11.test";
        }
        if (filePath === "/sys/class/net/eth0/operstate") {
          return "up";
        }
        return null;
      },
      runCommand: async () => ({ ok: true, output: "ok" }),
    });

    expect(bundle).toContain("26.11.test");
    expect(bundle).toContain("eth0: operstate=up");
  });
});
