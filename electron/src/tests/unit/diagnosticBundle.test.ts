import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  collectDiagnosticBundle,
  exportDiagnosticLogToFile,
  formatDiagnosticSyslogEntry,
  formatSyslogTimestamp,
  resolvePreferredExportPath,
  sanitizeGitUrl,
  sanitizeSensitiveText,
} from "@/helpers/ipc/troubleshoot/diagnostic-bundle";

// Exact regexes used by QiTech Log Viewer to detect and parse `journalctl -o short` text exports.
const VIEWER_SYSLOG_LINE_RE =
  /^([A-Z][a-z]{2}) +(\d{1,2}) (\d\d):(\d\d):(\d\d) (\S+) (.+?)(?:\[(\d+)\])?: (.*)$/;
const VIEWER_BOOT_SEP_RE = /^-- (Boot [0-9a-f]+|Reboot) --$/;
const VIEWER_EXPLANATION_PREFIX = "░░";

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
    ).toBe("/run/media/qitech/QITECH_USB/journal_2026-12-02_14-30-00.log");

    // Stale directory under /run/media/qitech not backed by /proc/mounts must be rejected.
    expect(
      resolveWithMounts(
        ["STALE_DIR"],
        "/dev/nvme0n1p2 / ext4 rw,relatime 0 0\n",
      ),
    ).toBe("journal_2026-12-02_14-30-00.log");

    // Non-writable mount falls back to bare filename.
    expect(
      resolveWithMounts(
        ["QITECH_USB"],
        "/dev/sda1 /run/media/qitech/QITECH_USB vfat rw,nosuid,nodev 0 0\n",
        false,
      ),
    ).toBe("journal_2026-12-02_14-30-00.log");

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
    ).toBe("/media/USB_STICK/journal_2026-12-02_14-30-00.log");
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

  it("formats syslog timestamps and indents embedded syslog-like body lines", () => {
    expect(formatSyslogTimestamp(new Date(2026, 11, 2, 4, 5, 9))).toBe(
      "Dec  2 04:05:09",
    );
    const entry = formatDiagnosticSyslogEntry(
      new Date(2026, 11, 2, 4, 5, 9),
      "nixos extra",
      "service-info",
      "summary\nline2",
      [
        "Dec  2 04:00:00 nixos kernel: should not start a new entry",
        "-- Reboot --",
        "░░ subject: should not become explanation",
        "SECRET_TOKEN=hide_me",
        "",
      ].join("\n"),
    );

    const lines = entry.split("\n");
    expect(VIEWER_SYSLOG_LINE_RE.test(lines[0])).toBe(true);
    expect(lines[0]).toBe(
      "Dec  2 04:05:09 nixos qitech-diagnostics[0]: [service-info] summary line2",
    );
    for (const continuation of lines.slice(1)) {
      expect(continuation.startsWith("  ")).toBe(true);
      expect(VIEWER_SYSLOG_LINE_RE.test(continuation)).toBe(false);
      expect(VIEWER_BOOT_SEP_RE.test(continuation)).toBe(false);
      expect(continuation.startsWith(VIEWER_EXPLANATION_PREFIX)).toBe(false);
    }
    expect(entry).toContain("SECRET_TOKEN=<REDACTED>");
    expect(entry).not.toContain("hide_me");
  });

  it("streams multi-boot journalctl -o short with sudo fallback, appends diagnostic entries, and redacts secrets", async () => {
    const journalCalls: string[][] = [];

    const bundle = await collectDiagnosticBundle({
      now: new Date(2026, 11, 2, 10, 0, 0),
      hostname: "nixos",
      platform: "linux",
      uiSnapshot: JSON.stringify({ ethercatState: { State: "Op" } }),
      environmentInfo: {
        qitechOs: true,
        qitechOsGitAbbreviation: "feat/ethercat-robustness-staging",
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
          if (args.includes("-b") && args.includes("-1")) {
            return {
              ok: true,
              output: [
                "-- No entries --",
                "Dec  2 08:00:00 nixos kernel: Linux version 6.12.10",
                "Dec  2 08:00:05 nixos qitech-control-server[100]: 2026-12-02T07:00:05.000Z INFO prev boot",
              ].join("\n"),
            };
          }
          if (args.includes("-b") && args.includes("0")) {
            return {
              ok: true,
              output: [
                "Dec  2 09:00:00 nixos kernel: Linux version 6.12.10",
                "Dec  2 09:05:00 nixos qitech-control-server[200]: 2026-12-02T08:05:00.000Z WARN GITHUB_TOKEN=ghp_streamsecret123456",
              ].join("\n"),
            };
          }
          if (args.includes("-t") && args.includes("qitech-nic-stats")) {
            return {
              ok: true,
              output:
                "Dec  2 09:55:00 nixos qitech-nic-stats[300]: [nic-stats] enp2s0: rx_crc_errors=3 API_KEY=nicsecret",
            };
          }
          if (args.includes("--list-boots")) {
            return { ok: true, output: "-1 aaa\n 0 bbb" };
          }
        }
        return { ok: false, output: "", error: "ENOENT" };
      },
    });

    const lines = bundle.trimEnd().split("\n");
    // QiTech Log Viewer checks the first 5 lines for standard `journalctl -o short` format.
    expect(lines.slice(0, 5).some((l) => VIEWER_SYSLOG_LINE_RE.test(l))).toBe(
      true,
    );
    expect(bundle).not.toContain("SECTION 0");
    expect(bundle).not.toContain("-- No entries --");

    const prevIdx = lines.findIndex((l) => l.includes("prev boot"));
    const sepIdx = lines.indexOf("-- Reboot --");
    const currIdx = lines.findIndex(
      (l) => l.includes("Linux version 6.12.10") && lines.indexOf(l) > sepIdx,
    );
    expect(prevIdx).toBeGreaterThanOrEqual(0);
    expect(sepIdx).toBeGreaterThan(prevIdx);
    expect(currIdx).toBeGreaterThan(sepIdx);

    // Every appended diagnostic snapshot must be a valid qitech-diagnostics[0] header.
    const diagHeaders = lines.filter((l) =>
      l.includes("qitech-diagnostics[0]: ["),
    );
    expect(diagHeaders).toHaveLength(4);
    for (const tag of [
      "[control-snapshot]",
      "[host-info]",
      "[network-info]",
      "[service-info]",
    ]) {
      expect(diagHeaders.some((h) => h.includes(tag))).toBe(true);
    }
    for (const header of diagHeaders) {
      expect(VIEWER_SYSLOG_LINE_RE.test(header)).toBe(true);
    }

    // Secrets redacted in both streamed journal lines and appended snapshot bodies.
    expect(bundle).toContain("https://github.com/qitechgmbh/control.git");
    expect(bundle).not.toContain("token@");
    expect(bundle).toContain("GITHUB_TOKEN=<REDACTED>");
    expect(bundle).not.toContain("ghp_streamsecret123456");
    expect(bundle).toContain("SECRET_TOKEN=<REDACTED>");
    expect(bundle).not.toContain("leakme");
    expect(bundle).toContain("rx_crc_errors=3 API_KEY=<REDACTED>");
    expect(bundle).not.toContain("nicsecret");
    expect(bundle).toContain("  --- ethtool enp2s0 ---");

    // Verify exact journalctl flags: bounded `-b -1`, unbounded `-b 0`, `-q`, `-o short`.
    expect(
      journalCalls.some(
        (a) =>
          a.includes("-q") &&
          a.includes("-b") &&
          a.includes("-1") &&
          a.includes("-n") &&
          a.includes("short"),
      ),
    ).toBe(true);
    expect(
      journalCalls.some(
        (a) =>
          a.includes("-q") &&
          a.includes("-b") &&
          a.includes("0") &&
          !a.includes("-n") &&
          a.includes("short"),
      ),
    ).toBe(true);
    expect(journalCalls.some((a) => a.includes("--list-boots"))).toBe(true);
    expect(
      journalCalls.some(
        (a) => a.includes("-t") && a.includes("qitech-nic-stats"),
      ),
    ).toBe(true);
  });

  it("omits -- Reboot -- when -b -1 has no entries and writes cleanly to disk", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qitech-diag-test-"));
    const outFile = path.join(tmpDir, "journal_2026-12-02_10-00-00.log");
    try {
      await exportDiagnosticLogToFile(outFile, {
        now: new Date(2026, 11, 2, 10, 0, 0),
        hostname: "nixos",
        platform: "linux",
        listDir: async (dir) =>
          dir === "/sys/class/net" ? ["lo", "eth0"] : [],
        readFile: async (filePath) => {
          if (filePath === "/run/current-system/nixos-version") {
            return "26.11.test";
          }
          if (filePath === "/sys/class/net/eth0/operstate") {
            return "up";
          }
          return null;
        },
        streamJournal: async (args, onLine) => {
          if (args.includes("-1")) {
            return {
              ok: false,
              linesWritten: 0,
              sawSyslogLine: false,
              error: "Data from the specified boot (-1) is not available",
            };
          }
          await onLine(
            sanitizeSensitiveText(
              "Dec  2 09:59:00 nixos qitech-control-server[1]: 2026-12-02T08:59:00Z INFO ready API_KEY=disksecret",
            ),
          );
          return { ok: true, linesWritten: 1, sawSyslogLine: true };
        },
        runCommand: async () => ({ ok: true, output: "ok" }),
      });

      const written = fs.readFileSync(outFile, "utf8");
      expect(written).not.toContain("-- Reboot --");
      expect(written).not.toContain("journalctl -b -1 stream error");
      expect(written).toContain("  26.11.test");
      expect(written).toContain("  eth0: operstate=up");
      expect(written).toContain("API_KEY=<REDACTED>");
      expect(written).not.toContain("disksecret");
      expect(VIEWER_SYSLOG_LINE_RE.test(written.split("\n")[0])).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
