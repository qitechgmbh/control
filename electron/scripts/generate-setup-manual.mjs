import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = path.resolve(__dirname, "../public/manuals/setup");

const SHARED_STYLES = `
  @page {
    size: A4;
    margin: 15mm 15mm 17mm 15mm;
  }

  * {
    box-sizing: border-box;
  }

  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    color: #18181b;
    font-size: 9.5pt;
    line-height: 1.45;
    margin: 0;
  }

  .cover {
    border-bottom: 2px solid #18181b;
    padding-bottom: 12px;
    margin-bottom: 16px;
  }

  .brand {
    font-size: 8.5pt;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #52525b;
    margin-bottom: 5px;
  }

  .doc-title {
    font-size: 19pt;
    font-weight: 700;
    line-height: 1.2;
    margin: 0 0 6px 0;
    color: #09090b;
  }

  .subtitle {
    font-size: 10pt;
    color: #3f3f46;
    margin: 0;
  }

  .meta {
    margin-top: 8px;
    font-size: 8.5pt;
    color: #52525b;
    display: flex;
    gap: 18px;
  }

  h1 {
    font-size: 13pt;
    margin: 18px 0 7px 0;
    padding-bottom: 4px;
    border-bottom: 1px solid #d4d4d8;
    color: #09090b;
    break-after: avoid;
    page-break-after: avoid;
  }

  h2 {
    font-size: 10.3pt;
    margin: 12px 0 4px 0;
    color: #18181b;
    break-after: avoid;
    page-break-after: avoid;
  }

  p {
    margin: 0 0 7px 0;
  }

  ul, ol {
    margin: 4px 0 8px 0;
    padding-left: 18px;
  }

  li {
    margin-bottom: 3.5px;
  }

  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 8.5pt;
    background: #f4f4f5;
    border: 1px solid #e4e4e7;
    border-radius: 3px;
    padding: 0 4px;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    margin: 8px 0 12px 0;
    font-size: 8.8pt;
    break-inside: avoid;
  }

  th, td {
    border: 1px solid #d4d4d8;
    padding: 5px 7px;
    text-align: left;
    vertical-align: top;
  }

  th {
    background: #f4f4f5;
    font-weight: 600;
    color: #18181b;
  }

  .callout {
    border-left: 4px solid #2563eb;
    background: #eff6ff;
    padding: 9px 12px;
    margin: 10px 0 14px 0;
    border-radius: 0 4px 4px 0;
    break-inside: avoid;
  }

  .callout.warn {
    border-left-color: #d97706;
    background: #fffbeb;
  }

  .callout.danger {
    border-left-color: #dc2626;
    background: #fef2f2;
  }

  .callout-title {
    font-weight: 700;
    margin-bottom: 3px;
    font-size: 9.5pt;
  }

  .swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    margin-right: 6px;
    vertical-align: middle;
  }

  .section-break {
    page-break-before: always;
    break-before: page;
  }
`;

function renderDocument({ lang, title, subtitle, meta, bodyHtml }) {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="cover">
    <div class="brand">QiTech Control — Setup &amp; Diagnostics Reference</div>
    <div class="doc-title">${title}</div>
    <p class="subtitle">${subtitle}</p>
    <div class="meta">${meta.map((item) => `<span>${item}</span>`).join("")}</div>
  </div>
  ${bodyHtml}
</body>
</html>`;
}

const ENGLISH_DOC = {
  lang: "en",
  title: "Setup, EtherCAT Diagnostics & Bus Safety Manual",
  subtitle:
    "Operator and technician reference for EtherCAT fieldbus stability, machine fallback behavior, cabling standards, PreOp/EEPROM workflows, and troubleshooting.",
  meta: [
    "Scope: QiTech Control Setup",
    "Cycle Rate: 1 kHz (1 ms)",
    "Language: English",
  ],
  bodyHtml: `
  <h1>1. Safety Behavior on Bus Disturbances</h1>
  <p>
    QiTech Control continuously monitors the EtherCAT fieldbus and the operational state (<code>OP</code>)
    of every discovered terminal. Whenever any terminal leaves <code>OP</code> or the Ethernet link drops,
    active machines transition immediately into a defined safe state and never ramp back up automatically.
  </p>

  <h2>1.1 Machine Fallback States</h2>
  <table>
    <thead>
      <tr>
        <th>Machine</th>
        <th>Active Mode Before Disturbance</th>
        <th>Automatic Safe Fallback</th>
        <th>Restart Requirement</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>Winder</strong></td>
        <td><code>Hold</code>, <code>Pull</code>, <code>Wind</code></td>
        <td><code>Standby</code> — all stepper drives disabled, speed ramps reset to 0</td>
        <td>All Winder steppers back in <code>OP</code>; manual mode start</td>
      </tr>
      <tr>
        <td><strong>Extruder</strong></td>
        <td><code>Extrude</code></td>
        <td><code>Heat</code> — screw motor stopped immediately, PID reset; temperature control stays active</td>
        <td>All EtherCAT terminals in <code>OP</code> &amp; melt temperature above floor; manual start</td>
      </tr>
      <tr>
        <td><strong>Aquapath</strong></td>
        <td><code>Auto</code></td>
        <td><code>Standby</code> — reservoir loops enter standby</td>
        <td>All EtherCAT terminals in <code>OP</code>; manual switch to <code>Auto</code></td>
      </tr>
    </tbody>
  </table>

  <div class="callout danger">
    <div class="callout-title">No Automatic Ramp-Up After Bus Recovery</div>
    Even if the EtherCAT master restores all terminals to <code>OP</code> in the background, motion and
    extrusion stay locked in their safe fallback mode until an operator explicitly restarts the machine.
  </div>

  <h2>1.2 Disturbance Banner &amp; Sidebar Status</h2>
  <ul>
    <li>
      <strong>Live terminal status banner:</strong> Whenever a disturbance occurs or at least one terminal is
      outside <code>OP</code>, a global banner appears at the top of the UI indicating whether the cause was a
      <strong>Link Drop (Cable / Connector)</strong>, <strong>Frame Losses</strong>, or a fatal
      <strong>Runtime Stop</strong>.
    </li>
    <li>
      <strong>Locked machine start:</strong> While any terminal remains outside <code>OP</code> (including
      during the 60-second flapping lockout), the banner states that machine start is locked and offers a
      <code>Reconnect</code> button.
    </li>
    <li>
      <strong>Ready indicator:</strong> As soon as every terminal returns to <code>OP</code>, the banner
      switches to green (<em>"Terminals ready again (OP) — machine can be started manually."</em>).
    </li>
    <li>
      <strong>Outages longer than 5 seconds:</strong> If cyclic communication fails continuously for more than
      <code>5 s</code>, the runtime stops cleanly and the last connected machines remain visible in the
      sidebar as <code>&lt;Machine&gt; (Link Lost)</code>. Clicking any <code>(Link Lost)</code> entry or the
      banner's <code>Reconnect</code> button triggers a single backend restart.
    </li>
  </ul>

  <h1>2. EtherCAT States, Watchdog &amp; 25 ms Retries</h1>
  <p>
    The EtherCAT master exchanges process data every <code>1 ms</code> using Distributed Clocks (DC SYNC0)
    and Linux <code>io_uring</code> raw Ethernet sockets.
  </p>

  <h2>2.1 EtherCAT State Machine</h2>
  <table>
    <thead>
      <tr>
        <th>State</th>
        <th>Meaning</th>
        <th>Process Data (PDO)</th>
      </tr>
    </thead>
    <tbody>
      <tr><td><code>Init</code></td><td>Master initializes NIC and scans bus topology.</td><td>Off</td></tr>
      <tr><td><code>PreOp</code></td><td>Mailbox/CoE SDO configuration, DC setup, and EEPROM identification.</td><td>Off</td></tr>
      <tr><td><code>SafeOp</code></td><td>Inputs are read; outputs stay in safe state while DC clocks lock.</td><td>Inputs only</td></tr>
      <tr><td><code>Op</code></td><td>Normal 1 kHz cyclic operation; inputs and outputs active.</td><td>Inputs + Outputs</td></tr>
    </tbody>
  </table>

  <h2>2.2 PDU Timeout (25 ms) &amp; Internal Retries</h2>
  <ul>
    <li>A healthy EtherCAT frame round-trip takes roughly <code>0.25 ms</code> on the wire.</li>
    <li>
      QiTech Control uses a default <code>pdu_timeout = 25 ms</code> with <code>RetryBehaviour::Count(2)</code>
      (up to 3 total transmissions per cycle, worst-case <code>75 ms</code>). This absorbs OS scheduling jitter
      without false alarms.
    </li>
    <li>
      Any cycle that succeeds after an internal retry takes <code>&ge; 25 ms</code>
      (<code>~25 ms</code> = 1 rescued retry, <code>~50 ms</code> = 2 rescued retries) and is counted under
      <strong>Rescued Retries</strong> and <strong>Frame Losses (incl. Retries)</strong>.
    </li>
  </ul>

  <h2>2.3 SyncManager Watchdog (0x0420) &amp; Background OP Recovery</h2>
  <ul>
    <li>
      <strong>Standard terminals (100 ms):</strong> Keep the Beckhoff default <code>100 ms</code> SyncManager
      watchdog. With <code>25 ms</code> PDU timeout, standard terminals tolerate up to
      <strong>3 consecutive lost frames</strong> (<code>75 ms &lt; 100 ms</code>) without leaving <code>OP</code>.
    </li>
    <li>
      <strong>Winder steppers (400 ms):</strong> <code>EL7031</code>, <code>EL7031-0030</code>, and
      <code>EL7041-0052</code> are configured in <code>PreOp</code> to a <code>400 ms</code> SyncManager
      watchdog, tolerating up to ~15 consecutive lost frames. Values above <code>400–410 ms</code> are rejected
      by <code>EL7031-0030</code> firmware with AL status <code>0x001F</code>.
    </li>
    <li>
      <strong>Background OP recovery &amp; flapping lockout:</strong> If a terminal drops from <code>OP</code>
      to <code>SafeOp</code> or <code>PreOp</code>, <code>op_recovery</code> automatically re-transitions it
      back to <code>OP</code>. If the same terminal drops more than <strong>5 times within 60 seconds</strong>,
      recovery locks out for 60 seconds to protect hardware; the banner remains red until recovery resumes or
      an operator clicks <code>Reconnect</code>.
    </li>
  </ul>

  <h1 class="section-break">3. Link Drops vs. Frame Losses &amp; Chart Reading Guide</h1>
  <p>
    Distinguishing a physical Ethernet link loss from frame corruption while the link stays up is the fastest
    way to isolate fieldbus problems.
  </p>

  <h2>3.1 Technical Comparison</h2>
  <table>
    <thead>
      <tr>
        <th>Metric</th>
        <th>How It Is Detected</th>
        <th>Typical Root Cause</th>
        <th>Typical Signature</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>Link Drops</strong></td>
        <td>Linux NIC carrier status <code>/sys/class/net/&lt;iface&gt;/carrier == 0</code> sampled on every failed or retried cycle (0 syscalls during healthy cycles).</td>
        <td>Loose RJ45 plug, worn barrel coupler, broken cable, intermittent 24 V supply on EK1100 coupler.</td>
        <td>1.2–1.7 s total dropout (IEEE 802.3u PHY <code>break_link_timer</code> + re-negotiation); counted as 1 episode per outage.</td>
      </tr>
      <tr>
        <td><strong>Frame Losses (incl. Retries)</strong></td>
        <td>Hard cycle failure or rescued PDU retry (<code>elapsed &ge; 25 ms</code>) observed while NIC carrier remained UP.</td>
        <td>EMI from VFD/motor cables, damaged cable shield, marginal patch cable, host RT scheduling spikes.</td>
        <td>Single-frame glitches (1/s) or short bursts without carrier loss; often absorbed before leaving <code>OP</code>.</td>
      </tr>
    </tbody>
  </table>

  <div class="callout warn">
    <div class="callout-title">Why Short RJ45 Contact Glitches Last ~1.6 Seconds (IEEE 802.3u)</div>
    On 100BASE-TX Ethernet, even a millisecond contact interruption at an RJ45 coupler forces the hardware PHY
    into <code>TRANSMIT_DISABLE</code> for the mandatory <code>break_link_timer</code> (1.2–1.5 s) plus
    auto-negotiation (~1.64 s total). This is fixed in PHY silicon and cannot be shortened by software.
    Never disable auto-negotiation (<code>autoneg off</code>), as parallel detection causes a half-duplex
    mismatch (~1.95 s outage + frame errors).
  </div>

  <h2>3.2 Reading the Setup &rarr; EtherCAT Diagnostics Page</h2>
  <ul>
    <li><strong>Summary Table &amp; KPI Cards:</strong> Show cumulative <code>Link Drops</code>, <code>Frame Losses (incl. Retries)</code>, <code>Rescued Retries</code>, <code>Peak / s</code>, <code>Peak Consecutive</code>, <code>1-Frame Glitch Seconds</code>, and <code>Burst Seconds</code>.</li>
    <li><span class="swatch" style="background:#7c3aed;"></span><strong>Link Drops (Purple):</strong> Number of physical link-drop episodes per second. Any non-zero spike points directly to a connector, coupler, cable, or EK1100 power issue.</li>
    <li><span class="swatch" style="background:#dc2626;"></span><strong>Frame Losses / s (Red):</strong> Lost frames per second while carrier remained up (includes internally rescued retries).</li>
    <li><span class="swatch" style="background:#d97706;"></span><strong>Max Consecutive (Amber):</strong> Longest streak of consecutive hard failed cycles in each 1-second bucket.</li>
  </ul>

  <h1>4. Cabling, Connectors &amp; EMC Checklist</h1>
  <ol>
    <li><strong>Use continuous cables:</strong> Replace inline RJ45 barrel couplers with a single continuous industrial CAT5e/CAT6 S/FTP patch cable with molded strain relief.</li>
    <li><strong>Secure locking connectors:</strong> Use industrial metal-latch RJ45 connectors (or M12 D-coded where specified) on vibrating assemblies such as winders and extruders.</li>
    <li><strong>Separate power and EtherCAT routing:</strong> Keep EtherCAT cables physically separated from Mitsubishi CS80 inverter motor cables and heater power lines; cross at 90&deg; if unavoidable.</li>
    <li><strong>Verify shielding &amp; grounding:</strong> Ensure DIN-rail ground and shielded RJ45 jacks have continuous low-impedance bonding to PE; avoid ground loops between cabinets.</li>
    <li><strong>Check EK1100 24 V supply:</strong> Verify stable 24 V DC power on the EK1100 bus coupler and secure spring-cage terminal seating; brownouts look identical to link drops.</li>
    <li><strong>Keep auto-negotiation enabled:</strong> Leave the control PC NIC at default 100BASE-TX Full-Duplex auto-negotiation.</li>
  </ol>

  <h1 class="section-break">5. EEPROM Identification, PreOp Mode &amp; Modbus RTU</h1>

  <h2>5.1 Identifying Machines via PreOp &amp; EEPROM</h2>
  <ol>
    <li>Open <code>Setup &rarr; Troubleshoot</code> and start intentional <strong>PreOp Mode</strong> when commissioning or replacing a Beckhoff coupler/terminal.</li>
    <li>In <code>PreOp</code>, cyclic outputs remain off while mailbox and EEPROM writes are enabled.</li>
    <li>Open <code>Setup &rarr; EtherCAT</code> to assign machine type, serial number, and role to EEPROM, then return to <code>Setup &rarr; Troubleshoot</code> and click <strong>Restart Backend Process</strong> to boot back into <code>Op</code>.</li>
    <li>During startup, the runtime retries <code>Init &rarr; PreOp</code> with progressive backoff (1 s, 2 s, 4 s, 8 s) if the coupler is still powering up.</li>
  </ol>

  <h2>5.2 Modbus RTU Port Assignment</h2>
  <ul>
    <li>Serial peripherals such as the laser diameter gauge connect over USB/RS-485 and are managed under <code>Setup &rarr; Modbus</code>.</li>
    <li>Assign the physical serial port and slave ID to the target machine serial; restart the backend so the runtime binds the updated assignment.</li>
  </ul>

  <h1>6. Troubleshooting, AL Status Codes &amp; Log Export</h1>
  <table>
    <thead>
      <tr>
        <th>Symptom / Code</th>
        <th>Likely Cause</th>
        <th>Recommended Action</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><code>Link Drops &gt; 0</code> / red Link Drop banner</td>
        <td>Loose RJ45 plug, faulty inline coupler, damaged patch cable, or EK1100 24 V dip.</td>
        <td>Inspect/replace cable and couplers; verify EK1100 LINK/ACT LEDs; click <code>Reconnect</code> if runtime stopped.</td>
      </tr>
      <tr>
        <td><code>Frame Losses &gt; 0</code> with <code>Link Drops == 0</code></td>
        <td>EMI coupling from VFD/heaters, damaged shield, or marginal cable quality.</td>
        <td>Re-route EtherCAT cable away from motor/heater leads; replace patch cable; verify PE shield bond.</td>
      </tr>
      <tr>
        <td>AL Status <code>0x001B</code> (Sync Manager Watchdog)</td>
        <td>Terminal missed cyclic frames longer than its SM watchdog (100 ms standard / 400 ms Winder steppers).</td>
        <td>Check <code>EtherCAT</code> chart for concurrent link drop or burst; wait for OP recovery or click <code>Reconnect</code>.</td>
      </tr>
      <tr>
        <td>AL Status <code>0x001F</code> (Invalid Watchdog)</td>
        <td>Configured watchdog exceeds terminal firmware limit (e.g. &gt; 400 ms on <code>EL7031-0030</code>).</td>
        <td>Verify unmodified QiTech Control build; report exact terminal revision and log export to QiTech support.</td>
      </tr>
      <tr>
        <td>AL Status <code>0x0030</code> (Invalid DC Sync)</td>
        <td>Distributed Clock SYNC0 timing or terminal mismatch during <code>PreOp &rarr; SafeOp</code>.</td>
        <td>Power-cycle EK1100 stack, verify terminal order matches machine layout, and click <code>Reconnect</code>.</td>
      </tr>
      <tr>
        <td>Banner stays red after cable re-plugged</td>
        <td>Terminal still recovering or in 60 s flapping lockout (&gt; 5 drops/min).</td>
        <td>Fix intermittent cable first, then wait up to 60 s or click <code>Reconnect</code> in the banner.</td>
      </tr>
      <tr>
        <td>Sidebar shows <code>&lt;Machine&gt; (Link Lost)</code></td>
        <td>Bus failure lasted &gt; 5 s and stopped the EtherCAT runtime.</td>
        <td>Restore cable/power and click the <code>(Link Lost)</code> sidebar item once to trigger backend reconnect.</td>
      </tr>
    </tbody>
  </table>

  <div class="callout">
    <div class="callout-title">Exporting Logs for Support</div>
    Open <code>Setup &rarr; Troubleshoot</code> to export the current system journal and diagnostic bundle.
    Always note the timestamp shown in the disturbance banner and whether <code>Link Drops</code> or
    <code>Frame Losses</code> incremented in the EtherCAT chart.
  </div>
`,
};

const GERMAN_DOC = {
  lang: "de",
  title: "Setup-, EtherCAT-Diagnose- & Bussicherheits-Handbuch",
  subtitle:
    "Bediener- und Techniker-Referenz für EtherCAT-Feldbusstabilität, Sicherheitsverhalten bei Störungen, Verkabelungsstandards, PreOp/EEPROM-Abläufe und Troubleshooting.",
  meta: [
    "Bereich: QiTech Control Setup",
    "Zykluszeit: 1 kHz (1 ms)",
    "Sprache: Deutsch",
  ],
  bodyHtml: `
  <h1>1. Sicherheitsverhalten bei Bus-Störungen</h1>
  <p>
    QiTech Control überwacht den EtherCAT-Feldbus sowie den Betriebszustand (<code>OP</code>) jeder
    erkannten Klemme kontinuierlich. Verlässt mindestens eine Klemme den Zustand <code>OP</code> oder bricht
    der Ethernet-Link ab, wechseln aktive Maschinen sofort in einen definierten sicheren Zustand und laufen
    niemals selbstständig wieder an.
  </p>

  <h2>1.1 Automatische Rückfallzustände der Maschinen</h2>
  <table>
    <thead>
      <tr>
        <th>Maschine</th>
        <th>Aktiver Modus vor Störung</th>
        <th>Sicherer Rückfallzustand</th>
        <th>Voraussetzung für Neustart</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>Winder</strong></td>
        <td><code>Hold</code>, <code>Pull</code>, <code>Wind</code></td>
        <td><code>Standby</code> — alle Stepper deaktiviert, Geschwindigkeitsrampen auf 0 zurückgesetzt</td>
        <td>Alle Winder-Stepper wieder in <code>OP</code>; manueller Modusstart</td>
      </tr>
      <tr>
        <td><strong>Extruder</strong></td>
        <td><code>Extrude</code></td>
        <td><code>Heat</code> — Schneckenantrieb sofort gestoppt, PID zurückgesetzt; Heizregelung bleibt aktiv</td>
        <td>Alle EtherCAT-Klemmen in <code>OP</code> &amp; Temperatur oberhalb Mindestgrenze; manueller Start</td>
      </tr>
      <tr>
        <td><strong>Aquapath</strong></td>
        <td><code>Auto</code></td>
        <td><code>Standby</code> — beide Kreisläufe wechseln in Standby</td>
        <td>Alle EtherCAT-Klemmen in <code>OP</code>; manuelles Umschalten auf <code>Auto</code></td>
      </tr>
    </tbody>
  </table>

  <div class="callout danger">
    <div class="callout-title">Kein automatisches Wiederanlaufen (No Auto-Ramp-Up)</div>
    Auch wenn der EtherCAT-Master Klemmen nach einer kurzen Störung im Hintergrund wieder nach
    <code>OP</code> bringt, bleiben Antriebe und Extrusion im sicheren Rückfallmodus, bis ein Bediener
    die Maschine bewusst manuell neu startet.
  </div>

  <h2>1.2 Störungsbanner &amp; Sidebar-Verhalten</h2>
  <ul>
    <li>
      <strong>Live-Klemmenstatus im Banner:</strong> Bei einer Bus-Störung oder solange mindestens eine
      Klemme außerhalb von <code>OP</code> ist, zeigt das globale Banner die konkrete Ursache an:
      <strong>Link-Abbruch (Kabel / Stecker)</strong>, <strong>Frame-Losses</strong> oder einen
      <strong>Runtime-Stopp</strong>.
    </li>
    <li>
      <strong>Gesperrter Maschinenstart:</strong> Solange nicht alle Klemmen in <code>OP</code> sind
      (einschließlich eines aktiven 60-s-Flapping-Lockouts), erklärt das Banner die Sperre für
      <code>Pull</code>/<code>Wind</code>/<code>Extrude</code>/<code>Auto</code> und bietet direkt einen
      <code>Reconnect</code>-Button an.
    </li>
    <li>
      <strong>Bereitschaftsmeldung:</strong> Sobald alle Klemmen wieder in <code>OP</code> sind, wechselt das
      Banner auf Grün (<em>„Klemmen wieder bereit (OP) — Maschine kann manuell gestartet werden.“</em>).
    </li>
    <li>
      <strong>Trennung länger als 5 Sekunden:</strong> Nach &gt; <code>5 s</code> durchgehendem Bus-Ausfall
      stoppt die Runtime kontrolliert. Die zuletzt verbundenen Maschinen bleiben in der Sidebar als
      <code>&lt;Maschine&gt; (Link Lost)</code> sichtbar; ein Klick darauf (oder auf <code>Reconnect</code>
      im Banner) startet genau einen gezielten Backend-Reconnect.
    </li>
  </ul>

  <h1>2. EtherCAT-Zustände, Watchdog &amp; 25-ms-Retries</h1>
  <p>
    Der EtherCAT-Master tauscht Prozessdaten im <code>1-ms</code>-Takt über Distributed Clocks (DC SYNC0)
    und Linux-<code>io_uring</code>-Raw-Sockets aus.
  </p>

  <h2>2.1 EtherCAT-Zustandsmaschine</h2>
  <table>
    <thead>
      <tr>
        <th>Zustand</th>
        <th>Bedeutung</th>
        <th>Prozessdaten (PDO)</th>
      </tr>
    </thead>
    <tbody>
      <tr><td><code>Init</code></td><td>Master initialisiert die Netzwerkkarte und scannt den Bus.</td><td>Aus</td></tr>
      <tr><td><code>PreOp</code></td><td>Mailbox-/CoE-SDO-Konfiguration, DC-Setup und EEPROM-Identifikation.</td><td>Aus</td></tr>
      <tr><td><code>SafeOp</code></td><td>Eingänge werden gelesen; Ausgänge bleiben sicher während DC einrastet.</td><td>Nur Eingänge</td></tr>
      <tr><td><code>Op</code></td><td>Regulärer 1-kHz-Zyklusbetrieb mit aktiven Ein- und Ausgängen.</td><td>Ein- &amp; Ausgänge</td></tr>
    </tbody>
  </table>

  <h2>2.2 PDU-Timeout (25 ms) &amp; interne Retries</h2>
  <ul>
    <li>Ein normaler EtherCAT-Frame benötigt auf dem Kabel ca. <code>0,25 ms</code> (Faktor 100 unter <code>25 ms</code>).</li>
    <li>
      QiTech Control arbeitet standardmäßig mit <code>pdu_timeout = 25 ms</code> und
      <code>RetryBehaviour::Count(2)</code> (bis zu 3 Übertragungen pro Zyklus, max. <code>75 ms</code>).
      Das bietet großen Sicherheitspuffer gegen Linux-Scheduling-Jitter ohne Fehlalarme.
    </li>
    <li>
      Jeder intern über Retry gerettete Zyklus dauert <code>&ge; 25 ms</code>
      (<code>~25 ms</code> = 1 geretteter Frame, <code>~50 ms</code> = 2 gerettete Frames) und wird exakt
      unter <strong>Rescued Retries</strong> sowie <strong>Frame Losses (inkl. Retries)</strong> gezählt.
    </li>
  </ul>

  <h2>2.3 SyncManager-Watchdog (0x0420) &amp; OP-Recovery</h2>
  <ul>
    <li>
      <strong>Standardklemmen (100 ms):</strong> Behalten den Beckhoff-Standard von <code>100 ms</code>. Mit
      <code>25 ms</code> PDU-Timeout überstehen sie bis zu <strong>3 verlorene Frames am Stück</strong>
      (<code>75 ms &lt; 100 ms</code>), ohne aus <code>OP</code> zu fallen.
    </li>
    <li>
      <strong>Winder-Stepper (400 ms):</strong> <code>EL7031</code>, <code>EL7031-0030</code> und
      <code>EL7041-0052</code> werden in <code>PreOp</code> gezielt auf <code>400 ms</code> gesetzt und
      überstehen damit bis zu ~15 verlorene Frames in Folge. Werte über <code>400–410 ms</code> lehnt die
      Firmware der <code>EL7031-0030</code> mit AL-Status <code>0x001F</code> ab.
    </li>
    <li>
      <strong>Hintergrund-OP-Recovery &amp; Flapping-Lockout:</strong> Fällt eine Klemme von <code>OP</code>
      nach <code>SafeOp</code>/<code>PreOp</code> zurück, führt <code>op_recovery</code> sie automatisch wieder
      nach <code>OP</code>. Bei mehr als <strong>5 Ausfällen in 60 Sekunden</strong> greift ein
      60-Sekunden-Lockout zum Hardwareschutz; das Banner bleibt so lange rot, bis die Sperre endet oder
      <code>Reconnect</code> gedrückt wird.
    </li>
  </ul>

  <h1 class="section-break">3. Link-Drops vs. Frame-Losses &amp; Chart-Lesehilfe</h1>
  <p>
    Die saubere Trennung zwischen physischem Link-Abbruch und Frame-Verlusten bei stehendem Link erlaubt eine
    sofortige Eingrenzung der Fehlerursache in der Halle.
  </p>

  <h2>3.1 Technischer Vergleich</h2>
  <table>
    <thead>
      <tr>
        <th>Messgröße</th>
        <th>Erkennung</th>
        <th>Typische Ursache</th>
        <th>Typisches Bild</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>Link Drops</strong></td>
        <td>Linux-Carrier-Status <code>/sys/class/net/&lt;iface&gt;/carrier == 0</code> bei jedem fehlgeschlagenen oder geretteten Zyklus (0 Syscalls im gesunden Zyklus).</td>
        <td>Wackeliger RJ45-Stecker, billige RJ45-Kupplung, Kabelbruch, 24-V-Einbruch am EK1100-Koppler.</td>
        <td>1,2–1,7 s Ausfall (IEEE 802.3u PHY <code>break_link_timer</code> + Re-Negotiation); exakt 1 Episode pro Unterbrechung.</td>
      </tr>
      <tr>
        <td><strong>Frame Losses (inkl. Retries)</strong></td>
        <td>Harter Zyklusfehler oder geretteter PDU-Retry (<code>elapsed &ge; 25 ms</code>), während der Ethernet-Carrier stabil auf UP blieb.</td>
        <td>EMV-Einstreuung durch Frequenzumrichter/Heizung, defekter Schirm, grenzwertiges Patchkabel, Host-Jitter.</td>
        <td>Einzelne 1-Frame-Glitches oder kurze Bursts ohne Carrier-Verlust; oft noch vor OP-Abfall abgefangen.</td>
      </tr>
    </tbody>
  </table>

  <div class="callout warn">
    <div class="callout-title">Warum kurze RJ45-Wackler zwingend ~1,6 Sekunden dauern (IEEE 802.3u)</div>
    Bei 100BASE-TX erzwingt selbst ein Millisekunden-Kontaktverlust an einer RJ45-Kupplung im PHY-Chip den
    fest verdrahteten <code>break_link_timer</code> (1,2–1,5 s Stummschaltung in <code>TRANSMIT_DISABLE</code>)
    plus Auto-Negotiation (gesamt ~1,64 s). Softwareseitig ist das nicht verkürzbar. Niemals
    <code>autoneg off</code> erzwingen — Parallel Detection führt sonst zu einem Half-Duplex-Mismatch
    (~1,95 s + Folgefehler).
  </div>

  <h2>3.2 Lesehilfe für Setup &rarr; EtherCAT</h2>
  <ul>
    <li><strong>Statustabelle &amp; KPI-Karten:</strong> Zeigen kumulative <code>Link Drops</code>, <code>Frame Losses (incl. Retries)</code>, <code>Rescued Retries</code>, <code>Peak / s</code>, <code>Peak Consecutive</code>, <code>1-Frame Glitch Seconds</code> und <code>Burst Seconds</code>.</li>
    <li><span class="swatch" style="background:#7c3aed;"></span><strong>Link Drops (Violett):</strong> Physische Link-Abbruch-Episoden pro Sekunde. Jeder Ausschlag weist direkt auf Stecker, Kupplung, Kabel oder EK1100-Versorgung hin.</li>
    <li><span class="swatch" style="background:#dc2626;"></span><strong>Frame Losses / s (Rot):</strong> Verlorene Frames pro Sekunde bei stehendem Ethernet-Link (inkl. intern geretteter Retries).</li>
    <li><span class="swatch" style="background:#d97706;"></span><strong>Max Consecutive (Orange):</strong> Längste Serie direkt aufeinanderfolgender harter Zyklusfehler im jeweiligen 1-Sekunden-Fenster.</li>
  </ul>

  <h1>4. Verkabelungs-, Steckverbinder- &amp; EMV-Checkliste</h1>
  <ol>
    <li><strong>Durchgehende Kabel einsetzen:</strong> Billige RJ45-Verbinder/Kupplungen auf der Linie entfernen und durch durchgehende industrielle CAT5e/CAT6-S/FTP-Kabel mit Zugentlastung ersetzen.</li>
    <li><strong>Industriestecker verwenden:</strong> An vibrierenden Baugruppen (Winder, Extruder) Metall-RJ45-Stecker mit stabiler Rastnase (oder M12 D-codiert) einsetzen.</li>
    <li><strong>Leistungs- und Buskabel trennen:</strong> EtherCAT-Leitungen räumlich getrennt von Frequenzumrichter-Motorkabeln (Mitsubishi CS80) und Heizleitungen verlegen; Kreuzungen möglichst im 90&deg;-Winkel.</li>
    <li><strong>Schirmung &amp; Erdung prüfen:</strong> Geschirmte RJ45-Buchsen und Hutschienen-PE sauber niederohmig erden; keine Masseschleifen zwischen Schaltschränken erzeugen.</li>
    <li><strong>24-V-Versorgung am EK1100 prüfen:</strong> Spannungseinbrüche oder lose Federzugklemmen am EK1100 erzeugen ein identisches Fehlerbild wie Kabel-Link-Drops.</li>
    <li><strong>Auto-Negotiation aktiv lassen:</strong> Netzwerkkarte des Steuer-PCs im Standardbetrieb (100BASE-TX Full-Duplex Auto-Negotiation) belassen.</li>
  </ol>

  <h1 class="section-break">5. EEPROM-Identifikation, PreOp-Modus &amp; Modbus RTU</h1>

  <h2>5.1 Maschinen über PreOp &amp; EEPROM identifizieren</h2>
  <ol>
    <li>Für Inbetriebnahme oder Klemmentausch unter <code>Setup &rarr; Troubleshoot</code> gezielt den <strong>PreOp-Modus</strong> starten.</li>
    <li>In <code>PreOp</code> bleiben alle Prozessausgänge inaktiv, während Mailbox-Kommunikation und EEPROM-Schreibvorgänge freigeschaltet sind.</li>
    <li>Unter <code>Setup &rarr; EtherCAT</code> Maschinentyp, Seriennummer und Rolle in das EEPROM schreiben und anschließend unter <code>Setup &rarr; Troubleshoot</code> auf <strong>Restart Backend Process</strong> klicken, damit der Master regulär in <code>Op</code> hochfährt.</li>
    <li>Beim Hochlauf wiederholt die Runtime <code>Init &rarr; PreOp</code> mit progressivem Backoff (1 s, 2 s, 4 s, 8 s), falls ein Koppler noch bootet.</li>
  </ol>

  <h2>5.2 Modbus-RTU-Portzuweisung</h2>
  <ul>
    <li>Serielle Geräte wie der Laserdurchmessersensor laufen über USB/RS-485 und werden unter <code>Setup &rarr; Modbus</code> zugeordnet.</li>
    <li>Nach dem Zuweisen von Port und Slave-ID das Backend neu starten, damit die Runtime die geänderte Zuordnung übernimmt.</li>
  </ul>

  <h1>6. Troubleshooting, häufige AL-Statuscodes &amp; Log-Export</h1>
  <table>
    <thead>
      <tr>
        <th>Symptom / Code</th>
        <th>Wahrscheinliche Ursache</th>
        <th>Empfohlene Maßnahme</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><code>Link Drops &gt; 0</code> / rotes Link-Drop-Banner</td>
        <td>Lockerer RJ45-Stecker, defekte Kupplung, Kabelbruch oder 24-V-Einbruch am EK1100.</td>
        <td>Kabel und Steckverbinder prüfen/tauschen, LINK/ACT-LEDs am EK1100 prüfen; bei Runtime-Stopp <code>Reconnect</code> klicken.</td>
      </tr>
      <tr>
        <td><code>Frame Losses &gt; 0</code> bei <code>Link Drops == 0</code></td>
        <td>EMV-Störungen durch FU/Heizungen, defekter Kabelschirm oder schlechte Patchkabel-Qualität.</td>
        <td>EtherCAT-Kabel von Motor-/Heizleitungen trennen, Patchkabel tauschen, Schirmanbindung prüfen.</td>
      </tr>
      <tr>
        <td>AL-Status <code>0x001B</code> (Sync Manager Watchdog)</td>
        <td>Klemme erhielt länger als ihren SM-Watchdog keine Zyklusdaten (100 ms Standard / 400 ms Winder-Stepper).</td>
        <td>Im <code>EtherCAT</code>-Chart auf gleichzeitigen Link-Drop/Burst prüfen; OP-Recovery abwarten oder <code>Reconnect</code> klicken.</td>
      </tr>
      <tr>
        <td>AL-Status <code>0x001F</code> (Invalid Watchdog)</td>
        <td>Gesetzter Watchdog überschreitet das Firmware-Limit der Klemme (z. B. &gt; 400 ms bei <code>EL7031-0030</code>).</td>
        <td>Unverändertes QiTech-Control-Release prüfen; Klemmenrevision und Log-Export an den Support senden.</td>
      </tr>
      <tr>
        <td>AL-Status <code>0x0030</code> (Invalid DC Sync)</td>
        <td>DC-SYNC0-Timing oder Klemmenreihenfolge passt beim Übergang <code>PreOp &rarr; SafeOp</code> nicht.</td>
        <td>EK1100-Klemmenblock kurz spannungsfrei schalten, Klemmenreihenfolge prüfen und <code>Reconnect</code> ausführen.</td>
      </tr>
      <tr>
        <td>Banner bleibt nach Kabel-Stecken rot</td>
        <td>Klemme noch im OP-Recovery oder im 60-s-Flapping-Lockout (&gt; 5 Ausfälle/Min.).</td>
        <td>Wackelkontakt zuerst beseitigen, dann bis zu 60 s warten oder <code>Reconnect</code> im Banner klicken.</td>
      </tr>
      <tr>
        <td>Sidebar zeigt <code>&lt;Maschine&gt; (Link Lost)</code></td>
        <td>Bus-Ausfall dauerte &gt; 5 s und hat die EtherCAT-Runtime gestoppt.</td>
        <td>Kabel/Versorgung wiederherstellen und einmal auf <code>(Link Lost)</code> in der Sidebar klicken.</td>
      </tr>
    </tbody>
  </table>

  <div class="callout">
    <div class="callout-title">Logs für den Support exportieren</div>
    Über <code>Setup &rarr; Troubleshoot</code> lassen sich System-Journal und Diagnosepaket exportieren.
    Bitte stets den Zeitstempel aus dem Störungsbanner sowie die Info notieren, ob im Chart
    <code>Link Drops</code> oder <code>Frame Losses</code> angestiegen sind.
  </div>
`,
};

function findChromeExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    const executablePath = findChromeExecutable();
    if (!executablePath) {
      throw new Error(
        "No Chromium/Chrome executable found. Install Playwright Chromium or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.",
      );
    }
    return await chromium.launch({ headless: true, executablePath });
  }
}

async function generateManuals() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const browser = await launchBrowser();

  try {
    for (const doc of [ENGLISH_DOC, GERMAN_DOC]) {
      const page = await browser.newPage();
      await page.setContent(renderDocument(doc), { waitUntil: "load" });
      const outPath = path.join(OUTPUT_DIR, `${doc.lang}.pdf`);
      await page.pdf({
        path: outPath,
        format: "A4",
        printBackground: true,
        outline: true,
        tagged: true,
        displayHeaderFooter: true,
        headerTemplate: "<div></div>",
        footerTemplate: `
          <div style="width:100%;font-size:8px;color:#71717a;padding:0 16mm;display:flex;justify-content:space-between;font-family:sans-serif;">
            <span>QiTech Control — Setup Manual (${doc.lang.toUpperCase()})</span>
            <span><span class="pageNumber"></span> / <span class="totalPages"></span></span>
          </div>`,
      });
      await page.close();
      console.log(`Generated ${outPath}`);
    }
  } finally {
    await browser.close();
  }
}

await generateManuals();
