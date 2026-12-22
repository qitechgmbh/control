import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { REMOVABLE_MOUNT_PATTERNS } from "../export/removable-media";

export type DiagnosticEnvironmentInfo = {
  qitechOs?: boolean;
  qitechOsGitTimestamp?: Date | string;
  qitechOsGitCommit?: string;
  qitechOsGitAbbreviation?: string;
  qitechOsGitUrl?: string;
};

export type UsbDiscoveryDeps = {
  platform?: NodeJS.Platform;
  username?: string;
  readdirSync?: (dir: string) => string[];
  statSync?: (target: string) => { isDirectory(): boolean };
  accessSync?: (target: string, mode?: number) => void;
  readProcMounts?: () => string | null;
};

export type CommandRunner = (
  command: string,
  args: string[],
  options?: { timeoutMs?: number; maxBufferBytes?: number },
) => Promise<{ ok: boolean; output: string; error?: string }>;

export type CollectDiagnosticBundleOptions = {
  uiSnapshot?: string;
  now?: Date;
  environmentInfo?: DiagnosticEnvironmentInfo;
  runCommand?: CommandRunner;
  readFile?: (filePath: string) => string | null | Promise<string | null>;
  listDir?: (dirPath: string) => string[] | Promise<string[]>;
  platform?: NodeJS.Platform;
};

const DEFAULT_TIMEOUT_MS = 15_000;
const JOURNAL_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const JOURNAL_MAX_LINES = "5000";
const BOOT_LIST_MAX_ENTRIES = "10";
const NIC_STATS_HISTORY_MAX_LINES = "100";
const PREV_BOOT_BACKEND_LINES = "1000";
const PREV_BOOT_KERNEL_LINES = "500";

const URL_CREDENTIALS_RE =
  /:\/\/(?:[^\s/@:"'<>]*:(?!\d+(?:[/?#]|$))[^\s"'<>]{0,256}@|[^/@\s]*@)/g;
const SENSITIVE_BEARER_RE = /\b(Bearer)\s+\S+/gi;
const GITHUB_TOKEN_RE = /\b(?:gh[pousr]_|github_pat_)\w{16,255}/g;
const AUTHORIZATION_RE =
  /(Authorization(?:\\?["'])?\s*[:=]\s*(?:\\?["'])?(?:(?:Basic|Bearer|Token)\s+)?)[^\s"'\\]+/gi;

const KEY_CHARS = "[\\w.-]{0,128}";
const SENSITIVE_KEY_PATTERN =
  `(?<![\\w.-])(?:${KEY_CHARS}(?:TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|(?:API|PRIVATE|ACCESS|AUTH|SIGNING|SSH)[_-]?KEY)${KEY_CHARS}` +
  `|${KEY_CHARS}AUTH\\d?(?:[_.-]${KEY_CHARS})?` +
  `|(?:${KEY_CHARS}[_.-])?(?:PASS|PSK)(?:[_.-]${KEY_CHARS})?` +
  `|${KEY_CHARS}_KEY)`;
const SENSITIVE_VALUE_PATTERN = `(?:(?:\\w{1,32}\\(){0,2}"(?:[^"\\\\]|\\\\.)*"?|\\\\"[^"]*"?|'[^']*'?|[^"'\\s]*)`;
const SENSITIVE_LINE_RE = new RegExp(
  `^(\\s*${SENSITIVE_KEY_PATTERN})=.*$`,
  "i",
);
const SENSITIVE_QUOTED_PAIR_RE = new RegExp(
  `("${SENSITIVE_KEY_PATTERN}=)[^"]*"`,
  "gi",
);
const SENSITIVE_INLINE_PAIR_RE = new RegExp(
  `(${SENSITIVE_KEY_PATTERN}(?:=|[ \\t]{1,8}=[ \\t]{1,8}(?=\\S)|(?:\\\\?["'])?\\s*:(?!:)\\s*(?=[^\\s[{])))${SENSITIVE_VALUE_PATTERN}`,
  "gi",
);
const SENSITIVE_CLI_OPTION_RE = new RegExp(
  `((?=--)${SENSITIVE_KEY_PATTERN}\\s+)(?!--)${SENSITIVE_VALUE_PATTERN}`,
  "gi",
);

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

const CPUSET_PATHS = [
  "/sys/fs/cgroup/cpuset.cpus.effective",
  "/sys/fs/cgroup/rt.slice/cpuset.cpus.effective",
  "/sys/fs/cgroup/system.slice/cpuset.cpus.effective",
  "/sys/fs/cgroup/user.slice/cpuset.cpus.effective",
] as const;

export function formatDiagnosticFilename(now: Date = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = pad2(now.getMonth() + 1);
  const dd = pad2(now.getDate());
  const hh = pad2(now.getHours());
  const min = pad2(now.getMinutes());
  const ss = pad2(now.getSeconds());
  return `qitech_diagnostics_${yyyy}-${mm}-${dd}_${hh}-${min}-${ss}.log`;
}

export function sanitizeGitUrl(url?: string): string | undefined {
  if (!url) return url;
  return url.replace(URL_CREDENTIALS_RE, "://");
}

export function sanitizeSensitiveText(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const sanitizedUrl = line
        .replace(URL_CREDENTIALS_RE, "://")
        .replace(GITHUB_TOKEN_RE, "<REDACTED>")
        .replace(SENSITIVE_BEARER_RE, "$1 <REDACTED>")
        .replace(AUTHORIZATION_RE, "$1<REDACTED>");
      if (SENSITIVE_LINE_RE.test(sanitizedUrl)) {
        return sanitizedUrl.replace(SENSITIVE_LINE_RE, "$1=<REDACTED>");
      }
      return sanitizedUrl
        .replace(SENSITIVE_QUOTED_PAIR_RE, '$1<REDACTED>"')
        .replace(SENSITIVE_INLINE_PAIR_RE, "$1<REDACTED>")
        .replace(SENSITIVE_CLI_OPTION_RE, "$1<REDACTED>");
    })
    .join("\n");
}

function parseProcMountPoints(procMounts: string | null): Set<string> {
  const mounts = new Set<string>();
  if (!procMounts) {
    return mounts;
  }
  for (const line of procMounts.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 2) {
      const mountPoint = parts[1].replace(/\\([0-7]{3})/g, (_, oct: string) =>
        String.fromCharCode(parseInt(oct, 8)),
      );
      mounts.add(mountPoint);
    }
  }
  return mounts;
}

function isRecognizedLinuxMount(
  candidate: string,
  activeMounts: Set<string>,
): boolean {
  return (
    activeMounts.has(candidate) &&
    REMOVABLE_MOUNT_PATTERNS.some((pattern) => pattern.test(candidate))
  );
}

function isWritableDirectory(
  candidate: string,
  statSync: (target: string) => { isDirectory(): boolean },
  accessSync: (target: string, mode?: number) => void,
): boolean {
  try {
    if (!statSync(candidate).isDirectory()) {
      return false;
    }
    accessSync(candidate, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function safeReaddir(
  dir: string,
  readdirSync: (target: string) => string[],
): string[] {
  try {
    return readdirSync(dir)
      .filter((entry) => entry && !entry.startsWith("."))
      .sort();
  } catch {
    return [];
  }
}

/**
 * Finds the first writable mounted USB drive directory on Linux (preferring
 * `/run/media/<user>/<label>` and `/media/<user>/<label>`).
 */
export function findMountedUsbDirectory(
  deps: UsbDiscoveryDeps = {},
): string | null {
  const platform = deps.platform ?? process.platform;
  if (platform !== "linux") {
    return null;
  }

  const readdirSync = deps.readdirSync ?? ((d) => fs.readdirSync(d));
  const statSync = deps.statSync ?? ((t) => fs.statSync(t));
  const accessSync = deps.accessSync ?? ((t, m) => fs.accessSync(t, m));
  const readProcMounts =
    deps.readProcMounts ?? (() => defaultReadFileSync("/proc/mounts"));
  const activeMounts = parseProcMountPoints(readProcMounts());
  if (activeMounts.size === 0) {
    return null;
  }

  let username = deps.username;
  if (!username) {
    try {
      username = os.userInfo().username;
    } catch {
      username = process.env.USER ?? "qitech";
    }
  }

  const singleLevelParents = Array.from(
    new Set(
      [
        username ? `/run/media/${username}` : null,
        "/run/media/qitech",
        username ? `/media/${username}` : null,
        "/media/qitech",
      ].filter((p): p is string => Boolean(p)),
    ),
  );

  for (const parent of singleLevelParents) {
    for (const entry of safeReaddir(parent, readdirSync)) {
      const candidate = path.posix.join(parent, entry);
      if (
        isRecognizedLinuxMount(candidate, activeMounts) &&
        isWritableDirectory(candidate, statSync, accessSync)
      ) {
        return candidate;
      }
    }
  }

  for (const twoLevelRoot of ["/run/media", "/media"]) {
    for (const userDir of safeReaddir(twoLevelRoot, readdirSync)) {
      const userPath = path.posix.join(twoLevelRoot, userDir);
      const children = safeReaddir(userPath, readdirSync);
      for (const child of children) {
        const candidate = path.posix.join(userPath, child);
        if (
          isRecognizedLinuxMount(candidate, activeMounts) &&
          isWritableDirectory(candidate, statSync, accessSync)
        ) {
          return candidate;
        }
      }
      if (
        twoLevelRoot === "/media" &&
        userDir !== "qitech" &&
        userDir !== username &&
        isRecognizedLinuxMount(userPath, activeMounts) &&
        isWritableDirectory(userPath, statSync, accessSync)
      ) {
        return userPath;
      }
    }
  }

  return null;
}

export function resolvePreferredExportPath(
  now: Date = new Date(),
  deps: UsbDiscoveryDeps = {},
): string {
  const fileName = formatDiagnosticFilename(now);
  const usbDir = findMountedUsbDirectory(deps);
  if (usbDir) {
    return path.posix.join(usbDir, fileName);
  }
  return fileName;
}

export const defaultCommandRunner: CommandRunner = (
  command,
  args,
  options = {},
) => {
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBuffer = options.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES;
  return new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      {
        encoding: "utf8",
        timeout,
        maxBuffer,
      },
      (error, stdout, stderr) => {
        const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
        if (error) {
          resolve({
            ok: false,
            output: combined,
            error: error.message,
          });
          return;
        }
        resolve({
          ok: true,
          output: combined,
        });
      },
    );
    child.stdin?.end();
  });
};

function defaultReadFileSync(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8").trim();
  } catch {
    return null;
  }
}

async function defaultReadFile(filePath: string): Promise<string | null> {
  try {
    return (await fs.promises.readFile(filePath, "utf8")).trim();
  } catch {
    return null;
  }
}

async function defaultListDir(dirPath: string): Promise<string[]> {
  try {
    return (await fs.promises.readdir(dirPath)).sort();
  } catch {
    return [];
  }
}

function formatSection(title: string, body: string): string {
  const bar = "=".repeat(80);
  return `${bar}\n${title}\n${bar}\n${body.trim() || "(empty)"}\n`;
}

function formatSubBlock(label: string, content: string): string {
  return `--- ${label} ---\n${content.trim() || "(empty)"}\n`;
}

async function runOrDescribe(
  runCommand: CommandRunner,
  command: string,
  args: string[],
  options?: { timeoutMs?: number; maxBufferBytes?: number },
): Promise<string> {
  const res = await runCommand(command, args, options);
  if (res.ok) {
    return res.output || "(no output)";
  }
  const errLine = `[command failed: ${command} ${args.join(" ")} -> ${res.error ?? "unknown error"}]`;
  return res.output ? `${errLine}\n${res.output}` : errLine;
}

async function runJournalctlWithFallback(
  runCommand: CommandRunner,
  args: string[],
  options?: { timeoutMs?: number; maxBufferBytes?: number },
): Promise<string> {
  const sudoRes = await runCommand(
    "sudo",
    ["-n", "journalctl", ...args],
    options,
  );
  if (sudoRes.ok) {
    return sudoRes.output || "(no journal entries)";
  }
  const directRes = await runCommand("journalctl", args, options);
  if (directRes.ok) {
    return directRes.output || "(no journal entries)";
  }
  const parts = [
    `[sudo journalctl ${args.join(" ")} failed: ${sudoRes.error ?? "unknown error"}]`,
    sudoRes.output,
    `[journalctl ${args.join(" ")} failed: ${directRes.error ?? "unknown error"}]`,
    directRes.output,
  ].filter(Boolean);
  return parts.join("\n");
}

async function collectSysClassNetStats(
  listDir: (dirPath: string) => string[] | Promise<string[]>,
  readFile: (filePath: string) => string | null | Promise<string | null>,
): Promise<string> {
  const ifaces = (await listDir("/sys/class/net")).filter(
    (name) => name !== "lo",
  );
  if (ifaces.length === 0) {
    return "(no non-loopback interfaces found under /sys/class/net)";
  }

  const statKeys = [
    "rx_packets",
    "tx_packets",
    "rx_errors",
    "tx_errors",
    "rx_dropped",
    "tx_dropped",
    "rx_crc_errors",
    "rx_frame_errors",
    "rx_fifo_errors",
    "rx_missed_errors",
    "tx_carrier_errors",
  ];

  const blocks: string[] = [];
  for (const iface of ifaces) {
    const base = `/sys/class/net/${iface}`;
    const [operstate, carrier, carrierChanges, speed, duplex, mtu] =
      await Promise.all([
        readFile(`${base}/operstate`),
        readFile(`${base}/carrier`),
        readFile(`${base}/carrier_changes`),
        readFile(`${base}/speed`),
        readFile(`${base}/duplex`),
        readFile(`${base}/mtu`),
      ]);

    const counterValues = await Promise.all(
      statKeys.map(
        async (key) =>
          `${key}=${(await readFile(`${base}/statistics/${key}`)) ?? "n/a"}`,
      ),
    );
    const counters = counterValues.join(" ");

    blocks.push(
      `${iface}: operstate=${operstate ?? "n/a"} carrier=${carrier ?? "n/a"} carrier_changes=${carrierChanges ?? "n/a"} speed=${speed ?? "n/a"} duplex=${duplex ?? "n/a"} mtu=${mtu ?? "n/a"}\n  ${counters}`,
    );
  }
  return blocks.join("\n");
}

export async function collectDiagnosticBundle(
  options: CollectDiagnosticBundleOptions = {},
): Promise<string> {
  const now = options.now ?? new Date();
  const runCommand = options.runCommand ?? defaultCommandRunner;
  const readFile = options.readFile ?? defaultReadFile;
  const listDir = options.listDir ?? defaultListDir;
  const platform = options.platform ?? process.platform;
  const envInfo = options.environmentInfo;

  const sections: string[] = [];

  const envSummary = {
    exportedAtIso: now.toISOString(),
    exportedAtLocal: now.toString(),
    hostname: os.hostname(),
    platform,
    arch: process.arch,
    nodeVersion: process.version,
    qitechOs: envInfo?.qitechOs ?? false,
    qitechOsGitAbbreviation: envInfo?.qitechOsGitAbbreviation ?? null,
    qitechOsGitCommit: envInfo?.qitechOsGitCommit ?? null,
    qitechOsGitTimestamp: envInfo?.qitechOsGitTimestamp
      ? envInfo.qitechOsGitTimestamp instanceof Date
        ? envInfo.qitechOsGitTimestamp.toISOString()
        : String(envInfo.qitechOsGitTimestamp)
      : null,
    qitechOsGitUrl: sanitizeGitUrl(envInfo?.qitechOsGitUrl) ?? null,
  };

  const section0Parts = [
    formatSubBlock("Export & Build Info", JSON.stringify(envSummary, null, 2)),
    formatSubBlock(
      "Live UI EtherCAT & Machine Snapshot",
      sanitizeSensitiveText(options.uiSnapshot ?? "(not provided)"),
    ),
  ];
  sections.push(
    formatSection(
      "SECTION 0: CONTROL VERSION & LIVE UI SNAPSHOT",
      section0Parts.join("\n"),
    ),
  );

  const [unameOut, lscpuOut, freeOut, uptimeOut, dfOut, lspciOut] =
    await Promise.all([
      runOrDescribe(runCommand, "uname", ["-a"]),
      runOrDescribe(runCommand, "lscpu", []),
      runOrDescribe(runCommand, "free", ["-h"]),
      runOrDescribe(runCommand, "uptime", []),
      runOrDescribe(runCommand, "df", ["-h"]),
      runOrDescribe(runCommand, "lspci", ["-nnk"]),
    ]);

  const [nixosVersionRaw, osReleaseRaw, procCmdlineRaw, cpusetEntries] =
    await Promise.all([
      readFile("/run/current-system/nixos-version"),
      readFile("/etc/os-release"),
      readFile("/proc/cmdline"),
      Promise.all(
        CPUSET_PATHS.map(
          async (cpusetPath) =>
            `${cpusetPath}: ${(await readFile(cpusetPath)) ?? "(not available)"}`,
        ),
      ),
    ]);
  const nixosVersion = nixosVersionRaw ?? "(not available)";
  const osRelease = osReleaseRaw ?? "(not available)";
  const procCmdline = procCmdlineRaw ?? "(not available)";
  const cpusetLines = cpusetEntries.join("\n");
  const bootList = await runJournalctlWithFallback(
    runCommand,
    ["--list-boots", "-n", BOOT_LIST_MAX_ENTRIES, "--no-pager"],
    {
      timeoutMs: DEFAULT_TIMEOUT_MS,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    },
  );

  const section1Parts = [
    formatSubBlock("uname -a", unameOut),
    formatSubBlock("/run/current-system/nixos-version", nixosVersion),
    formatSubBlock("/etc/os-release", osRelease),
    formatSubBlock("/proc/cmdline", sanitizeSensitiveText(procCmdline)),
    formatSubBlock("cgroup cpusets (effective)", cpusetLines),
    formatSubBlock("uptime", uptimeOut),
    formatSubBlock(
      `journalctl --list-boots -n ${BOOT_LIST_MAX_ENTRIES}`,
      sanitizeSensitiveText(bootList),
    ),
    formatSubBlock("free -h", freeOut),
    formatSubBlock("df -h", dfOut),
    formatSubBlock("lscpu", lscpuOut),
    formatSubBlock("lspci -nnk", lspciOut),
  ];
  sections.push(
    formatSection(
      "SECTION 1: HOST HARDWARE, OS, KERNEL & CPU",
      section1Parts.join("\n"),
    ),
  );

  const ipLinkOut = await runOrDescribe(runCommand, "ip", [
    "-d",
    "-s",
    "-s",
    "link",
  ]);
  const [sysNetStats, procInterruptsRaw, sysClassNetEntries] =
    await Promise.all([
      collectSysClassNetStats(listDir, readFile),
      readFile("/proc/interrupts"),
      listDir("/sys/class/net"),
    ]);
  const procInterrupts = procInterruptsRaw ?? "(not available)";

  const nonLoopbackIfaces = sysClassNetEntries.filter((name) => name !== "lo");
  const ethtoolBlocks: string[] = [];
  for (const iface of nonLoopbackIfaces) {
    const [drv, link, eee, stats] = await Promise.all([
      runOrDescribe(runCommand, "ethtool", ["-i", iface]),
      runOrDescribe(runCommand, "ethtool", [iface]),
      runOrDescribe(runCommand, "ethtool", ["--show-eee", iface]),
      runOrDescribe(runCommand, "ethtool", ["-S", iface]),
    ]);
    ethtoolBlocks.push(formatSubBlock(`ethtool -i ${iface}`, drv));
    ethtoolBlocks.push(formatSubBlock(`ethtool ${iface}`, link));
    ethtoolBlocks.push(formatSubBlock(`ethtool --show-eee ${iface}`, eee));
    ethtoolBlocks.push(formatSubBlock(`ethtool -S ${iface}`, stats));
  }

  const nicStatsHistory = await runJournalctlWithFallback(
    runCommand,
    [
      "-t",
      "qitech-nic-stats",
      "-n",
      NIC_STATS_HISTORY_MAX_LINES,
      "--no-pager",
      "-o",
      "short-iso-precise",
    ],
    {
      timeoutMs: DEFAULT_TIMEOUT_MS,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    },
  );

  const section2Parts = [
    formatSubBlock("ip -d -s -s link", ipLinkOut),
    formatSubBlock("/sys/class/net statistics", sysNetStats),
    ...ethtoolBlocks,
    formatSubBlock("/proc/interrupts", procInterrupts),
    formatSubBlock(
      `NIC counter history (journalctl -t qitech-nic-stats -n ${NIC_STATS_HISTORY_MAX_LINES})`,
      sanitizeSensitiveText(nicStatsHistory),
    ),
  ];
  sections.push(
    formatSection(
      "SECTION 2: NETWORK INTERFACES, LINK & NIC ERROR COUNTERS",
      section2Parts.join("\n"),
    ),
  );

  const [svcStatus, svcShow, svcEnv] = await Promise.all([
    runOrDescribe(runCommand, "sudo", [
      "-n",
      "systemctl",
      "status",
      "qitech-control-server",
      "--no-pager",
      "-l",
    ]),
    runOrDescribe(runCommand, "sudo", [
      "-n",
      "systemctl",
      "show",
      "qitech-control-server",
      "-p",
      "ActiveState,SubState,Result,ExecMainStartTimestamp,ExecMainExitTimestamp,NRestarts,CPUAffinity,CPUSchedulingPolicy,CPUSchedulingPriority,LimitMEMLOCK,Environment",
    ]),
    runOrDescribe(runCommand, "sudo", ["-n", "systemctl", "show-environment"]),
  ]);

  const section3Parts = [
    formatSubBlock(
      "systemctl status qitech-control-server",
      sanitizeSensitiveText(svcStatus),
    ),
    formatSubBlock(
      "systemctl show qitech-control-server",
      sanitizeSensitiveText(svcShow),
    ),
    formatSubBlock("systemctl show-environment", sanitizeSensitiveText(svcEnv)),
  ];
  sections.push(
    formatSection(
      "SECTION 3: SERVICE STATUS & ENVIRONMENT (qitech-control-server)",
      section3Parts.join("\n"),
    ),
  );

  const kernelLogs = await runJournalctlWithFallback(
    runCommand,
    [
      "_TRANSPORT=kernel",
      "-n",
      JOURNAL_MAX_LINES,
      "--no-pager",
      "-o",
      "short-iso-precise",
    ],
    {
      timeoutMs: JOURNAL_TIMEOUT_MS,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    },
  );
  sections.push(
    formatSection(
      `SECTION 4: KERNEL LOGS ACROSS BOOTS (journalctl _TRANSPORT=kernel -n ${JOURNAL_MAX_LINES})`,
      sanitizeSensitiveText(kernelLogs),
    ),
  );

  const backendLogs = await runJournalctlWithFallback(
    runCommand,
    [
      "-u",
      "qitech-control-server",
      "-n",
      JOURNAL_MAX_LINES,
      "--no-pager",
      "-o",
      "short-iso-precise",
    ],
    {
      timeoutMs: JOURNAL_TIMEOUT_MS,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    },
  );
  sections.push(
    formatSection(
      `SECTION 5: FULL BACKEND SERVICE LOGS ACROSS BOOTS (journalctl -u qitech-control-server -n ${JOURNAL_MAX_LINES})`,
      sanitizeSensitiveText(backendLogs),
    ),
  );

  const prevBootBackendLogs = await runJournalctlWithFallback(
    runCommand,
    [
      "-u",
      "qitech-control-server",
      "-b",
      "-1",
      "-n",
      PREV_BOOT_BACKEND_LINES,
      "--no-pager",
      "-o",
      "short-iso-precise",
    ],
    {
      timeoutMs: DEFAULT_TIMEOUT_MS,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    },
  );
  const prevBootKernelLogs = await runJournalctlWithFallback(
    runCommand,
    [
      "-k",
      "-b",
      "-1",
      "-n",
      PREV_BOOT_KERNEL_LINES,
      "--no-pager",
      "-o",
      "short-iso-precise",
    ],
    {
      timeoutMs: DEFAULT_TIMEOUT_MS,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    },
  );
  const section6Parts = [
    formatSubBlock(
      `journalctl -u qitech-control-server -b -1 -n ${PREV_BOOT_BACKEND_LINES}`,
      sanitizeSensitiveText(prevBootBackendLogs),
    ),
    formatSubBlock(
      `journalctl -k -b -1 -n ${PREV_BOOT_KERNEL_LINES}`,
      sanitizeSensitiveText(prevBootKernelLogs),
    ),
  ];
  sections.push(
    formatSection(
      "SECTION 6: PREVIOUS BOOT LOGS TAIL (-b -1)",
      section6Parts.join("\n"),
    ),
  );

  return sections.join("\n");
}
