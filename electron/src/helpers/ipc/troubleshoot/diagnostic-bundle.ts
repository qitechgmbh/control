import { execFile, spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import readline from "readline";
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

export type JournalStreamResult = {
  ok: boolean;
  linesWritten: number;
  sawSyslogLine: boolean;
  error?: string;
};

export type JournalStreamRunner = (
  args: string[],
  onLine: (line: string) => void | Promise<void>,
  options?: { timeoutMs?: number },
) => Promise<JournalStreamResult>;

export type CollectDiagnosticBundleOptions = {
  uiSnapshot?: string;
  now?: Date;
  hostname?: string;
  environmentInfo?: DiagnosticEnvironmentInfo;
  runCommand?: CommandRunner;
  streamJournal?: JournalStreamRunner;
  readFile?: (filePath: string) => string | null | Promise<string | null>;
  listDir?: (dirPath: string) => string[] | Promise<string[]>;
  platform?: NodeJS.Platform;
};

const DEFAULT_TIMEOUT_MS = 15_000;
const JOURNAL_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const STDERR_CAPTURE_LIMIT = 4096;
const FILE_FLUSH_CHUNK_CHARS = 64 * 1024;
const BOOT_LIST_MAX_ENTRIES = "10";
const NIC_STATS_HISTORY_MAX_LINES = "100";
const PREV_BOOT_MAX_LINES = "10000";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const SYSLOG_LINE_RE = /^[A-Z][a-z]{2} +\d{1,2} \d\d:\d\d:\d\d \S+ .+?: /;
const JOURNAL_NOISE_RE = /^(?:-- No entries --|-- Journal (?:begins|ends) at )/;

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
  return `journal_${yyyy}-${mm}-${dd}_${hh}-${min}-${ss}.log`;
}

export function formatSyslogTimestamp(now: Date): string {
  const month = MONTHS[now.getMonth()];
  const day = String(now.getDate()).padStart(2, " ");
  return `${month} ${day} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
}

export function formatDiagnosticSyslogEntry(
  now: Date,
  hostname: string,
  tag: string,
  summary: string,
  body: string,
): string {
  const safeHost = hostname.trim().split(/\s+/)[0] || "localhost";
  const safeSummary = sanitizeSensitiveText(summary).replace(/\r?\n/g, " ");
  const header = `${formatSyslogTimestamp(now)} ${safeHost} qitech-diagnostics[0]: [${tag}] ${safeSummary}`;

  const rawLines = sanitizeSensitiveText(body).split(/\r?\n/);
  while (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }
  if (rawLines.length === 0) {
    return header;
  }

  // Indent every non-empty continuation line so text journal parsers attach it to this entry.
  const indented = rawLines.map((line) => (line === "" ? "" : `  ${line}`));
  return `${header}\n${indented.join("\n")}`;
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
        env: { ...process.env, LC_TIME: "C" },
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

async function streamSingleJournalCommand(
  command: string,
  args: string[],
  onLine: (line: string) => void | Promise<void>,
  timeoutMs: number,
): Promise<JournalStreamResult> {
  const child = spawn(command, args, {
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, LC_TIME: "C" },
  });

  let stderrBuf = "";
  let timedOut = false;
  let linesWritten = 0;
  let sawSyslogLine = false;

  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGTERM");
  }, timeoutMs);

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    if (stderrBuf.length < STDERR_CAPTURE_LIMIT) {
      stderrBuf += chunk.slice(0, STDERR_CAPTURE_LIMIT - stderrBuf.length);
    }
  });

  const exitPromise = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
    spawnError?: string;
  }>((resolve) => {
    let settled = false;
    child.once("error", (err) => {
      if (!settled) {
        settled = true;
        resolve({ code: null, signal: null, spawnError: err.message });
      }
    });
    child.once("close", (code, signal) => {
      if (!settled) {
        settled = true;
        resolve({ code, signal });
      }
    });
  });

  try {
    const rl = readline.createInterface({
      input: child.stdout,
      crlfDelay: Infinity,
    });
    for await (const rawLine of rl) {
      const line = rawLine.replace(/\r$/, "");
      if (!line || JOURNAL_NOISE_RE.test(line)) {
        continue;
      }
      if (SYSLOG_LINE_RE.test(line)) {
        sawSyslogLine = true;
      }
      linesWritten += 1;
      await onLine(sanitizeSensitiveText(line));
    }
  } catch (err) {
    clearTimeout(timer);
    child.kill("SIGTERM");
    await exitPromise;
    return {
      ok: false,
      linesWritten,
      sawSyslogLine,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const exit = await exitPromise;
  clearTimeout(timer);

  if (exit.spawnError) {
    return { ok: false, linesWritten, sawSyslogLine, error: exit.spawnError };
  }
  if (timedOut) {
    return {
      ok: false,
      linesWritten,
      sawSyslogLine,
      error: `timed out after ${timeoutMs} ms`,
    };
  }
  if (exit.code !== 0) {
    const detail = stderrBuf.trim();
    const reason =
      detail ||
      (exit.signal
        ? `terminated by signal ${exit.signal}`
        : `exit code ${exit.code}`);
    return { ok: false, linesWritten, sawSyslogLine, error: reason };
  }
  return { ok: true, linesWritten, sawSyslogLine };
}

export const defaultJournalStreamRunner: JournalStreamRunner = async (
  args,
  onLine,
  options = {},
) => {
  const timeoutMs = options.timeoutMs ?? JOURNAL_TIMEOUT_MS;
  const sudoRes = await streamSingleJournalCommand(
    "sudo",
    ["-n", "journalctl", ...args],
    onLine,
    timeoutMs,
  );
  if (sudoRes.ok || sudoRes.linesWritten > 0) {
    return sudoRes;
  }
  const directRes = await streamSingleJournalCommand(
    "journalctl",
    args,
    onLine,
    timeoutMs,
  );
  if (directRes.ok) {
    return directRes;
  }
  return {
    ...directRes,
    error: `sudo: ${sudoRes.error ?? "failed"}; direct: ${directRes.error ?? "failed"}`,
  };
};

function createCommandJournalStreamer(
  runCommand: CommandRunner,
): JournalStreamRunner {
  return async (args, onLine, options = {}) => {
    const timeoutMs = options.timeoutMs ?? JOURNAL_TIMEOUT_MS;
    const emitOutput = async (
      output: string,
    ): Promise<{ linesWritten: number; sawSyslogLine: boolean }> => {
      let linesWritten = 0;
      let sawSyslogLine = false;
      for (const rawLine of output.split(/\r?\n/)) {
        if (!rawLine || JOURNAL_NOISE_RE.test(rawLine)) {
          continue;
        }
        if (SYSLOG_LINE_RE.test(rawLine)) {
          sawSyslogLine = true;
        }
        linesWritten += 1;
        await onLine(sanitizeSensitiveText(rawLine));
      }
      return { linesWritten, sawSyslogLine };
    };

    const sudoRes = await runCommand("sudo", ["-n", "journalctl", ...args], {
      timeoutMs,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    });
    if (sudoRes.ok) {
      return { ok: true, ...(await emitOutput(sudoRes.output)) };
    }

    const directRes = await runCommand("journalctl", args, {
      timeoutMs,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    });
    if (directRes.ok) {
      return { ok: true, ...(await emitOutput(directRes.output)) };
    }

    return {
      ok: false,
      linesWritten: 0,
      sawSyslogLine: false,
      error: `sudo: ${sudoRes.error ?? "failed"}; direct: ${directRes.error ?? "failed"}`,
    };
  };
}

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

export async function writeDiagnosticLog(
  writeLine: (line: string) => void | Promise<void>,
  options: CollectDiagnosticBundleOptions = {},
): Promise<void> {
  const runCommand = options.runCommand ?? defaultCommandRunner;
  const streamJournal =
    options.streamJournal ??
    (options.runCommand
      ? createCommandJournalStreamer(options.runCommand)
      : defaultJournalStreamRunner);
  const readFile = options.readFile ?? defaultReadFile;
  const listDir = options.listDir ?? defaultListDir;
  const platform = options.platform ?? process.platform;
  const envInfo = options.environmentInfo;

  // Stream previous boot (bounded) and full current boot in native `journalctl -o short` format
  // so text journal viewers parse boots, releases, updates, kernel links, and backend logs directly.
  const prevBoot = await streamJournal(
    ["-q", "-b", "-1", "-n", PREV_BOOT_MAX_LINES, "--no-pager", "-o", "short"],
    writeLine,
    { timeoutMs: JOURNAL_TIMEOUT_MS },
  );
  if (prevBoot.sawSyslogLine) {
    await writeLine("-- Reboot --");
  }

  const currentBoot = await streamJournal(
    ["-q", "-b", "0", "--no-pager", "-o", "short"],
    writeLine,
    { timeoutMs: JOURNAL_TIMEOUT_MS },
  );

  const snapshotNow = options.now ?? new Date();
  const hostname = options.hostname ?? os.hostname();

  const envSummary = {
    exportedAtIso: snapshotNow.toISOString(),
    exportedAtLocal: snapshotNow.toString(),
    hostname,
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

  const controlBody = [
    formatSubBlock("Export & Build Info", JSON.stringify(envSummary, null, 2)),
    formatSubBlock(
      "Live UI EtherCAT & Machine Snapshot",
      sanitizeSensitiveText(options.uiSnapshot ?? "(not provided)"),
    ),
  ].join("\n");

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
  const bootList = await runJournalctlWithFallback(
    runCommand,
    ["-q", "--list-boots", "-n", BOOT_LIST_MAX_ENTRIES, "--no-pager"],
    {
      timeoutMs: DEFAULT_TIMEOUT_MS,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    },
  );

  const hostBody = [
    formatSubBlock("uname -a", unameOut),
    formatSubBlock(
      "/run/current-system/nixos-version",
      nixosVersionRaw ?? "(not available)",
    ),
    formatSubBlock("/etc/os-release", osReleaseRaw ?? "(not available)"),
    formatSubBlock(
      "/proc/cmdline",
      sanitizeSensitiveText(procCmdlineRaw ?? "(not available)"),
    ),
    formatSubBlock("cgroup cpusets (effective)", cpusetEntries.join("\n")),
    formatSubBlock("uptime", uptimeOut),
    formatSubBlock(
      `journalctl -q --list-boots -n ${BOOT_LIST_MAX_ENTRIES}`,
      sanitizeSensitiveText(bootList),
    ),
    formatSubBlock("free -h", freeOut),
    formatSubBlock("df -h", dfOut),
    formatSubBlock("lscpu", lscpuOut),
    formatSubBlock("lspci -nnk", lspciOut),
  ].join("\n");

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
      "-q",
      "-t",
      "qitech-nic-stats",
      "-n",
      NIC_STATS_HISTORY_MAX_LINES,
      "--no-pager",
      "-o",
      "short",
    ],
    {
      timeoutMs: DEFAULT_TIMEOUT_MS,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    },
  );

  const networkBody = [
    formatSubBlock("ip -d -s -s link", ipLinkOut),
    formatSubBlock("/sys/class/net statistics", sysNetStats),
    ...ethtoolBlocks,
    formatSubBlock("/proc/interrupts", procInterruptsRaw ?? "(not available)"),
    formatSubBlock(
      `NIC counter history (journalctl -q -t qitech-nic-stats -n ${NIC_STATS_HISTORY_MAX_LINES})`,
      sanitizeSensitiveText(nicStatsHistory),
    ),
  ].join("\n");

  const [svcStatus, svcShow, svcEnv] = await Promise.all([
    runOrDescribe(runCommand, "sudo", [
      "-n",
      "systemctl",
      "status",
      "qitech-control-server",
      "--no-pager",
      "-l",
      "-n",
      "0",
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

  const serviceParts = [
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
  if (!currentBoot.ok) {
    serviceParts.push(
      formatSubBlock(
        "journalctl -b 0 stream error",
        sanitizeSensitiveText(
          `${currentBoot.error ?? "unknown error"} (linesWritten=${currentBoot.linesWritten})`,
        ),
      ),
    );
  }
  if (!prevBoot.ok && prevBoot.linesWritten > 0) {
    serviceParts.push(
      formatSubBlock(
        "journalctl -b -1 stream error",
        sanitizeSensitiveText(
          `${prevBoot.error ?? "unknown error"} (linesWritten=${prevBoot.linesWritten})`,
        ),
      ),
    );
  }

  const entries: Array<[string, string, string]> = [
    [
      "control-snapshot",
      "Export & build info and live UI EtherCAT snapshot",
      controlBody,
    ],
    ["host-info", "Host hardware, OS, kernel, cpuset, and boot list", hostBody],
    [
      "network-info",
      "Network interfaces, ethtool, interrupts, and NIC counter history",
      networkBody,
    ],
    [
      "service-info",
      "qitech-control-server status and environment",
      serviceParts.join("\n"),
    ],
  ];

  for (const [tag, summary, body] of entries) {
    await writeLine(
      formatDiagnosticSyslogEntry(snapshotNow, hostname, tag, summary, body),
    );
  }
}

export async function collectDiagnosticBundle(
  options: CollectDiagnosticBundleOptions = {},
): Promise<string> {
  const lines: string[] = [];
  await writeDiagnosticLog((line) => {
    lines.push(line);
  }, options);
  return `${lines.join("\n")}\n`;
}

export async function exportDiagnosticLogToFile(
  filePath: string,
  options: CollectDiagnosticBundleOptions = {},
): Promise<void> {
  const handle = await fs.promises.open(filePath, "w");
  let chunk = "";
  const flush = async () => {
    if (!chunk) return;
    await handle.write(chunk, null, "utf8");
    chunk = "";
  };

  try {
    await writeDiagnosticLog(async (line) => {
      chunk += `${line}\n`;
      if (chunk.length >= FILE_FLUSH_CHUNK_CHARS) {
        await flush();
      }
    }, options);
    await flush();
    await handle.sync();
  } finally {
    await handle.close();
  }
}
