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

  it("survives command failures and redacts secrets across assembled bundle", async () => {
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
        return { ok: false, output: "", error: "ENOENT" };
      },
    });

    expect(bundle).toContain("https://github.com/qitechgmbh/control.git");
    expect(bundle).not.toContain("token@");
    expect(bundle).toContain("SECRET_TOKEN=<REDACTED>");
    expect(bundle).not.toContain("leakme");
    expect(bundle).toContain("--- ethtool enp2s0 ---");
    expect(bundle).toContain("SECTION 5: FULL BACKEND SERVICE LOGS");
  });
});
