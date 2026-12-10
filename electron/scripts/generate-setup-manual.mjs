import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = path.resolve(__dirname, "../public/manuals/setup");
const ASSETS_DIR = path.resolve(__dirname, "assets");

function loadAssetDataUri(filename) {
  const fullPath = path.join(ASSETS_DIR, filename);
  const bytes = fs.readFileSync(fullPath);
  return `data:image/jpeg;base64,${bytes.toString("base64")}`;
}

const GOOD_CONNECTOR_IMG = loadAssetDataUri("connector-good.jpg");
const BAD_CONNECTOR_IMG = loadAssetDataUri("connector-bad.jpg");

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
    font-size: 9.8pt;
    line-height: 1.48;
    margin: 0;
  }

  .cover {
    border-bottom: 2.5px solid #18181b;
    padding-bottom: 12px;
    margin-bottom: 18px;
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
    font-size: 20pt;
    font-weight: 700;
    line-height: 1.18;
    margin: 0 0 6px 0;
    color: #09090b;
  }

  .subtitle {
    font-size: 10.2pt;
    color: #3f3f46;
    margin: 0;
  }

  .meta {
    margin-top: 9px;
    font-size: 8.5pt;
    color: #52525b;
    display: flex;
    gap: 18px;
  }

  h1 {
    font-size: 13.5pt;
    margin: 20px 0 8px 0;
    padding-bottom: 4px;
    border-bottom: 1.5px solid #e4e4e7;
    color: #09090b;
    break-after: avoid;
    page-break-after: avoid;
  }

  h2 {
    font-size: 10.6pt;
    margin: 14px 0 5px 0;
    color: #18181b;
    break-after: avoid;
    page-break-after: avoid;
  }

  p {
    margin: 0 0 8px 0;
  }

  ul, ol {
    margin: 4px 0 10px 0;
    padding-left: 18px;
  }

  li {
    margin-bottom: 4px;
  }

  .pill {
    display: inline-block;
    font-size: 8.6pt;
    font-weight: 600;
    background: #f4f4f5;
    border: 1px solid #d4d4d8;
    border-radius: 4px;
    padding: 0 5px;
    color: #18181b;
  }

  .callout {
    border-left: 4px solid #2563eb;
    background: #eff6ff;
    padding: 10px 13px;
    margin: 12px 0 14px 0;
    border-radius: 0 6px 6px 0;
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

  .callout.good {
    border-left-color: #16a34a;
    background: #f0fdf4;
  }

  .callout-title {
    font-weight: 700;
    margin-bottom: 3px;
    font-size: 9.6pt;
  }

  .machine-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
    margin: 10px 0 14px 0;
    break-inside: avoid;
  }

  .machine-card {
    border: 1px solid #d4d4d8;
    border-radius: 8px;
    background: #fafafa;
    padding: 10px 11px;
  }

  .machine-card-name {
    font-size: 10.2pt;
    font-weight: 700;
    color: #09090b;
    margin-bottom: 6px;
  }

  .mode-flow {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 7px;
    font-size: 8.5pt;
    font-weight: 600;
  }

  .mode-from {
    background: #e4e4e7;
    color: #27272a;
    padding: 2px 6px;
    border-radius: 4px;
  }

  .mode-to {
    background: #fef3c7;
    border: 1px solid #f59e0b;
    color: #92400e;
    padding: 2px 6px;
    border-radius: 4px;
  }

  .machine-card p {
    font-size: 8.7pt;
    color: #3f3f46;
    margin: 0;
    line-height: 1.4;
  }

  /* Visual UI mockups inside PDF */
  .ui-frame {
    border: 1px solid #d4d4d8;
    border-radius: 10px;
    background: #f8fafc;
    padding: 11px 12px;
    margin: 10px 0 13px 0;
    break-inside: avoid;
  }

  .ui-caption {
    font-size: 8.3pt;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #52525b;
    margin-bottom: 7px;
  }

  .banner-mock {
    border-radius: 8px;
    padding: 10px 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .banner-mock.red {
    border: 1.5px solid #fca5a5;
    background: #fef2f2;
    color: #7f1d1d;
  }

  .banner-mock.green {
    border: 1.5px solid #86efac;
    background: #f0fdf4;
    color: #14532d;
  }

  .banner-mock-title {
    font-weight: 700;
    font-size: 9.4pt;
    margin-bottom: 2px;
  }

  .banner-mock-text {
    font-size: 8.5pt;
    margin: 0;
    opacity: 0.92;
  }

  .mock-btn {
    flex-shrink: 0;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 6px;
    padding: 5px 10px;
    font-size: 8.5pt;
    font-weight: 600;
    color: #18181b;
  }

  .sidebar-demo {
    display: flex;
    gap: 14px;
    align-items: center;
  }

  .sidebar-mock {
    width: 175px;
    flex-shrink: 0;
    background: #e4e4e7;
    border-radius: 8px;
    padding: 8px;
  }

  .sidebar-logo {
    text-align: center;
    font-weight: 800;
    letter-spacing: 0.08em;
    font-size: 10pt;
    margin-bottom: 7px;
    color: #18181b;
  }

  .sidebar-item-lost {
    border: 1.5px solid #f59e0b;
    background: #fffbeb;
    color: #78350f;
    border-radius: 6px;
    padding: 6px 8px;
    text-align: center;
    margin-bottom: 6px;
  }

  .sidebar-item-lost .top {
    font-weight: 700;
    font-size: 8.5pt;
  }

  .sidebar-item-lost .sub {
    font-size: 7.6pt;
    color: #92400e;
  }

  .sidebar-item-plain {
    background: #f4f4f5;
    border-radius: 6px;
    padding: 6px 8px;
    text-align: center;
    font-size: 8.5pt;
    color: #3f3f46;
  }

  /* Connector photo comparison */
  .photo-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
    margin: 10px 0 14px 0;
    break-inside: avoid;
  }

  .photo-card {
    border-radius: 10px;
    overflow: hidden;
    border: 1.5px solid #d4d4d8;
    background: #ffffff;
  }

  .photo-card.good {
    border-color: #22c55e;
  }

  .photo-card.caution {
    border-color: #f59e0b;
  }

  .photo-card img {
    width: 100%;
    height: 205px;
    object-fit: cover;
    display: block;
  }

  .photo-badge {
    display: inline-block;
    font-size: 8pt;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 999px;
    margin-bottom: 5px;
  }

  .photo-badge.good {
    background: #dcfce7;
    color: #166534;
  }

  .photo-badge.caution {
    background: #fef3c7;
    color: #92400e;
  }

  .photo-body {
    padding: 10px 12px 12px 12px;
  }

  .photo-title {
    font-size: 9.9pt;
    font-weight: 700;
    margin: 0 0 5px 0;
    color: #09090b;
  }

  .photo-body p {
    font-size: 8.8pt;
    color: #3f3f46;
    margin: 0;
    line-height: 1.44;
  }

  /* Step flow for log export */
  .step-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
    margin: 10px 0 14px 0;
    break-inside: avoid;
  }

  .step-card {
    border: 1px solid #d4d4d8;
    border-radius: 8px;
    background: #ffffff;
    padding: 10px 11px;
  }

  .step-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: 999px;
    background: #18181b;
    color: #ffffff;
    font-size: 8.8pt;
    font-weight: 700;
    margin-bottom: 6px;
  }

  .step-title {
    font-weight: 700;
    font-size: 9.4pt;
    margin-bottom: 4px;
    color: #09090b;
  }

  .step-card p {
    font-size: 8.6pt;
    color: #3f3f46;
    margin: 0;
    line-height: 1.4;
  }

  .export-ui {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .tab-bar {
    display: flex;
    gap: 6px;
    background: #e4e4e7;
    padding: 4px;
    border-radius: 7px;
    font-size: 8.3pt;
  }

  .tab-item {
    padding: 3px 8px;
    border-radius: 5px;
    color: #52525b;
  }

  .tab-item.active {
    background: #ffffff;
    color: #09090b;
    font-weight: 700;
  }

  .arrow {
    color: #71717a;
    font-weight: 700;
  }

  .export-btn-mock {
    background: #18181b;
    color: #ffffff;
    border-radius: 6px;
    padding: 5px 11px;
    font-size: 8.5pt;
    font-weight: 600;
  }

  .section-break {
    page-break-before: always;
    break-before: page;
  }
`;

function renderDocument({ lang, brand, title, subtitle, meta, bodyHtml }) {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="cover">
    <div class="brand">${brand}</div>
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
  brand: "QiTech Control — Operator Guide",
  title: "Setup, Connection Safety & Support Guide",
  subtitle:
    "Practical operator guide explaining how machines react to connection interruptions, what on-screen messages mean, how to check connectors, and how to export logs for QiTech Support.",
  meta: ["Audience: Machine Operators", "Section: Setup", "Language: English"],
  bodyHtml: `
  <h1>1. Machine Safety Behavior on Connection Loss</h1>
  <p>
    QiTech Control continuously monitors the connection to every attached machine. Very brief disturbances are
    absorbed automatically without interrupting production. If the connection is interrupted longer, active
    machines immediately switch to a defined safe state to protect material and operators.
  </p>

  <h2>1.1 Automatic Safe Fallback States</h2>
  <div class="machine-grid">
    <div class="machine-card">
      <div class="machine-card-name">Winder</div>
      <div class="mode-flow">
        <span class="mode-from">Hold / Pull / Wind</span>
        <span>&rarr;</span>
        <span class="mode-to">Standby</span>
      </div>
      <p>All drives stop and switch off immediately so filament cannot wrap or snap uncontrolled.</p>
    </div>
    <div class="machine-card">
      <div class="machine-card-name">Extruder</div>
      <div class="mode-flow">
        <span class="mode-from">Extrude</span>
        <span>&rarr;</span>
        <span class="mode-to">Heat</span>
      </div>
      <p>The screw motor stops immediately while heating stays controlled to keep the melt ready.</p>
    </div>
    <div class="machine-card">
      <div class="machine-card-name">Aquapath</div>
      <div class="mode-flow">
        <span class="mode-from">Auto</span>
        <span>&rarr;</span>
        <span class="mode-to">Standby</span>
      </div>
      <p>Both cooling loops pause safely in Standby until restarted manually.</p>
    </div>
  </div>

  <div class="callout danger">
    <div class="callout-title">No Automatic Restart of Motion</div>
    A machine never starts moving or extruding on its own after a connection returns. Once the connection is
    stable again, check the machine and restart the desired mode manually.
  </div>

  <h2>1.2 Short vs. Long Interruptions</h2>
  <ul>
    <li>
      <strong>Interruption up to 30 seconds (with machine power on):</strong> Your machines remain visible in
      the sidebar. As soon as the cable is seated again, the system reconnects automatically without restarting
      the control software — wait for the green ready banner and start manually.
    </li>
    <li>
      <strong>Interruption longer than 30 seconds (or machine powered off):</strong> The control service stops
      the active bus session cleanly and marks the affected machines in the sidebar as
      <span class="pill">&lt;Machine&gt; (Link Lost)</span> so you can reconnect with a single tap.
    </li>
  </ul>

  <h1 class="section-break">2. Status Messages and Reconnecting</h1>
  <p>
    Whenever a connection issue happens, a clear banner appears at the top of the screen telling you what
    occurred and what you can do next.
  </p>

  <div class="ui-frame">
    <div class="ui-caption">Red Warning Banner — Connection Interrupted / Machine Start Locked</div>
    <div class="banner-mock red">
      <div>
        <div class="banner-mock-title">&#9888; EtherCAT Link Drop (Cable / Connector)</div>
        <p class="banner-mock-text">
          Physical Ethernet link dropped. Check connectors and cabling. Active machines switched to safe
          Standby / Heat mode. Machine start stays locked until all modules are ready again.
        </p>
      </div>
      <div class="mock-btn">&#8635; Reconnect</div>
    </div>
  </div>

  <ul>
    <li>
      <strong>Link Drop (Cable / Connector):</strong> The cable connection was physically interrupted (for
      example, a loose plug, bumped cable, or missing power at the machine).
    </li>
    <li>
      <strong>Frame Losses:</strong> The cable stayed plugged in, but data packets were disturbed on the line
      (for example, due to an unstable connector or electrical interference).
    </li>
  </ul>

  <div class="ui-frame">
    <div class="ui-caption">Green Ready Banner — Safe to Restart Manually</div>
    <div class="banner-mock green">
      <div>
        <div class="banner-mock-title">&#10003; Connection Restored</div>
        <p class="banner-mock-text">
          Terminals ready again (OP) — machine can be started manually.
        </p>
      </div>
      <div class="mock-btn">&times; Dismiss</div>
    </div>
  </div>

  <div class="ui-frame">
    <div class="ui-caption">Sidebar After &gt; 30 Seconds Disconnected — One-Tap Reconnect</div>
    <div class="sidebar-demo">
      <div class="sidebar-mock">
        <div class="sidebar-logo">QITECH</div>
        <div class="sidebar-item-lost">
          <div class="top">Winder (Link Lost)</div>
          <div class="sub">Click to reconnect</div>
        </div>
        <div class="sidebar-item-plain">Setup</div>
      </div>
      <div>
        <p>
          If a machine was disconnected for more than 30 seconds, it stays visible in the sidebar as
          <span class="pill">(Link Lost)</span>. Check the cable and power first, then tap the machine entry
          once (or press <span class="pill">Reconnect</span> in the banner) to re-establish the connection.
        </p>
        <p style="margin-bottom:0;color:#52525b;font-size:8.8pt;">
          Optional: Under <span class="pill">Setup &rarr; EtherCAT</span> you can also see at a glance whether
          cable interruptions (<em>Link Drops</em>) or short line disturbances (<em>Frame Losses</em>) occurred.
        </p>
      </div>
    </div>
  </div>

  <h1 class="section-break">3. Connectors and Cabling</h1>
  <p>
    Most unexpected connection stops are caused by mechanical movement at the panel connector or patch cable.
    Both connector variants shown below can be found on QiTech machines:
  </p>

  <div class="photo-grid">
    <div class="photo-card good">
      <img src="${GOOD_CONNECTOR_IMG}" alt="Recommended metal-shielded RJ45 panel connector" />
      <div class="photo-body">
        <span class="photo-badge good">Very Reliable</span>
        <div class="photo-title">Variant A — Metal-Shielded Socket</div>
        <p>
          Recognizable by the silver metal housing inside the RJ45 opening. This connector provides very stable
          mechanical guidance and reliably achieves trouble-free operation.
        </p>
      </div>
    </div>
    <div class="photo-card caution">
      <img src="${BAD_CONNECTOR_IMG}" alt="Alternative black CAT.6 RJ45 panel connector" />
      <div class="photo-body">
        <span class="photo-badge caution">Check Fit if Issues Occur</span>
        <div class="photo-title">Variant B — Black "CAT.6" Panel Coupler</div>
        <p>
          This connector should generally work as well. However, if you experience repeated interruptions or
          connection warnings, it often helps to firmly reseat the plug and secure the cable against tension or
          vibration.
        </p>
      </div>
    </div>
  </div>

  <h2>3.1 Quick Mechanical Check</h2>
  <ul>
    <li><strong>Seat plugs firmly:</strong> Press the network plug in until the latch clicks audibly.</li>
    <li><strong>Relieve cable strain:</strong> Make sure hanging cables do not pull sideways on the panel socket; fix the cable near the housing with a clip or cable tie if needed.</li>
    <li><strong>Check machine power:</strong> Verify that the affected machine is powered on and its status LEDs are lit.</li>
  </ul>

  <div class="callout good">
    <div class="callout-title">Need a Replacement Connector?</div>
    If Variant B continues to cause connection interruptions despite careful seating and strain relief, please
    contact <strong>QiTech Support</strong> — we will gladly provide a replacement connector.
  </div>

  <h1 class="section-break">4. Exporting Diagnostic Logs and Contacting Support</h1>
  <p>
    If a problem repeats or you are unsure about the cause, you do <strong>not</strong> need to inspect graphs
    or diagnose technical details yourself. Simply export the diagnostic logs and send the file to QiTech Support.
  </p>

  <div class="ui-frame">
    <div class="ui-caption">Where to Find Log Export on the Panel</div>
    <div class="export-ui">
      <div class="tab-bar">
        <span class="tab-item">EtherCAT</span>
        <span class="tab-item">Machines</span>
        <span class="tab-item active">Troubleshoot</span>
        <span class="tab-item">Manual</span>
      </div>
      <span class="arrow">&rarr;</span>
      <span class="export-btn-mock">&#8681; Export Logs</span>
    </div>
  </div>

  <div class="step-grid">
    <div class="step-card">
      <div class="step-num">1</div>
      <div class="step-title">Insert USB Drive</div>
      <p>Plug a USB flash drive into the HMI panel so the log archive is saved directly onto it.</p>
    </div>
    <div class="step-card">
      <div class="step-num">2</div>
      <div class="step-title">Tap "Export Logs"</div>
      <p>Open <span class="pill">Setup &rarr; Troubleshoot</span> and press <span class="pill">Export Logs</span>. Wait for the confirmation message.</p>
    </div>
    <div class="step-card">
      <div class="step-num">3</div>
      <div class="step-title">Send to QiTech Support</div>
      <p>Send the saved archive to QiTech Support along with a short note on which machine stopped and approximately when.</p>
    </div>
  </div>

  <div class="callout">
    <div class="callout-title">Helpful Tip When Contacting Support</div>
    A quick photo of the error banner on screen (or the connector on the affected machine) together with the
    exported log archive helps our team resolve your issue as fast as possible.
  </div>
`,
};

const GERMAN_DOC = {
  lang: "de",
  brand: "QiTech Control — Bediener-Handbuch",
  title: "Setup-, Verbindungssicherheits- & Support-Handbuch",
  subtitle:
    "Praxishandbuch für Maschinenbediener: wie Maschinen auf Verbindungsstörungen reagieren, was Meldungen auf dem Bildschirm bedeuten, worauf bei Steckverbindern zu achten ist und wie Logs für den Support exportiert werden.",
  meta: ["Zielgruppe: Maschinenbediener", "Bereich: Setup", "Sprache: Deutsch"],
  bodyHtml: `
  <h1>1. Sicherheitsverhalten bei Verbindungsstörungen</h1>
  <p>
    QiTech Control überwacht die Verbindung zu jeder angeschlossenen Maschine laufend. Sehr kurze Störungen
    werden automatisch abgefangen, ohne den Betrieb zu unterbrechen. Dauert eine Unterbrechung länger, wechseln
    aktive Maschinen sofort in einen sicheren Zustand, um Material und Bediener zu schützen.
  </p>

  <h2>1.1 Automatische sichere Rückfallzustände</h2>
  <div class="machine-grid">
    <div class="machine-card">
      <div class="machine-card-name">Winder</div>
      <div class="mode-flow">
        <span class="mode-from">Hold / Pull / Wind</span>
        <span>&rarr;</span>
        <span class="mode-to">Standby</span>
      </div>
      <p>Alle Antriebe stoppen sofort und schalten ab, damit sich kein Filament unkontrolliert aufwickelt oder reißt.</p>
    </div>
    <div class="machine-card">
      <div class="machine-card-name">Extruder</div>
      <div class="mode-flow">
        <span class="mode-from">Extrude</span>
        <span>&rarr;</span>
        <span class="mode-to">Heat</span>
      </div>
      <p>Der Schneckenantrieb stoppt sofort, während die Heizung weiter geregelt bleibt und die Schmelze warm hält.</p>
    </div>
    <div class="machine-card">
      <div class="machine-card-name">Aquapath</div>
      <div class="mode-flow">
        <span class="mode-from">Auto</span>
        <span>&rarr;</span>
        <span class="mode-to">Standby</span>
      </div>
      <p>Beide Kreisläufe pausieren sicher im Standby, bis sie bewusst neu gestartet werden.</p>
    </div>
  </div>

  <div class="callout danger">
    <div class="callout-title">Kein automatisches Wiederanlaufen</div>
    Eine Maschine startet nach einer Störung niemals von selbst wieder los. Sobald die Verbindung wieder steht,
    prüfen Sie kurz die Maschine und starten den gewünschten Modus wieder manuell.
  </div>

  <h2>1.2 Kurze vs. längere Unterbrechungen</h2>
  <ul>
    <li>
      <strong>Unterbrechung bis 30 Sekunden (Maschine bleibt eingeschaltet):</strong> Ihre Maschinen bleiben in
      der Seitenleiste sichtbar. Sobald das Kabel wieder richtig sitzt, verbindet sich das System automatisch
      und ohne Neustart weiter — warten Sie auf das grüne Bereitschaftsbanner und starten Sie manuell.
    </li>
    <li>
      <strong>Unterbrechung länger als 30 Sekunden (oder Maschine ausgeschaltet):</strong> Die Steuerung beendet
      die Sitzung sauber und zeigt die betroffenen Maschinen in der Seitenleiste als
      <span class="pill">&lt;Maschine&gt; (Link Lost)</span> an, sodass Sie mit einem Klick neu verbinden können.
    </li>
  </ul>

  <h1 class="section-break">2. Statusmeldungen und Wiederverbindung</h1>
  <p>
    Tritt eine Verbindungsstörung auf, erscheint oben auf dem Bildschirm ein klarer Hinweis, der die Ursache
    und den nächsten Schritt beschreibt.
  </p>

  <div class="ui-frame">
    <div class="ui-caption">Rotes Warnbanner — Verbindung gestört / Maschinenstart gesperrt</div>
    <div class="banner-mock red">
      <div>
        <div class="banner-mock-title">&#9888; EtherCAT Link Drop (Cable / Connector)</div>
        <p class="banner-mock-text">
          Die Kabelverbindung wurde unterbrochen. Stecker und Kabel prüfen. Aktive Maschinen sind sicher in
          Standby / Heat gewechselt. Der Start bleibt gesperrt, bis alle Module wieder bereit sind.
        </p>
      </div>
      <div class="mock-btn">&#8635; Reconnect</div>
    </div>
  </div>

  <ul>
    <li>
      <strong>Link Drop (Kabel / Stecker):</strong> Die physische Kabelverbindung wurde unterbrochen (z.&nbsp;B.
      lockerer Stecker, angestoßenes Kabel oder fehlende Stromversorgung an der Maschine).
    </li>
    <li>
      <strong>Frame Losses (Verbindungsstörung):</strong> Das Kabel war eingesteckt, aber Datenpakete auf der
      Leitung wurden gestört (z.&nbsp;B. durch einen unruhigen Steckkontakt oder äußere Störeinflüsse).
    </li>
  </ul>

  <div class="ui-frame">
    <div class="ui-caption">Grünes Bereitschaftsbanner — Maschine kann wieder manuell gestartet werden</div>
    <div class="banner-mock green">
      <div>
        <div class="banner-mock-title">&#10003; Verbindung wiederhergestellt</div>
        <p class="banner-mock-text">
          Klemmen wieder bereit (OP) — Maschine kann manuell gestartet werden.
        </p>
      </div>
      <div class="mock-btn">&times; Dismiss</div>
    </div>
  </div>

  <div class="ui-frame">
    <div class="ui-caption">Seitenleiste nach &gt; 30 Sekunden Trennung — Wiederverbindung per Klick</div>
    <div class="sidebar-demo">
      <div class="sidebar-mock">
        <div class="sidebar-logo">QITECH</div>
        <div class="sidebar-item-lost">
          <div class="top">Winder (Link Lost)</div>
          <div class="sub">Click to reconnect</div>
        </div>
        <div class="sidebar-item-plain">Setup</div>
      </div>
      <div>
        <p>
          War eine Maschine länger als 30 Sekunden getrennt, bleibt sie in der Seitenleiste als
          <span class="pill">(Link Lost)</span> sichtbar. Prüfen Sie zuerst Kabel und Stromversorgung und
          tippen Sie dann einmal auf den Eintrag (oder auf <span class="pill">Reconnect</span> im Banner).
        </p>
        <p style="margin-bottom:0;color:#52525b;font-size:8.8pt;">
          Optional: Unter <span class="pill">Setup &rarr; EtherCAT</span> lässt sich bei Bedarf grob ablesen,
          ob Kabel-Abbrüche (<em>Link Drops</em>) oder kurzzeitige Leitungsstörungen (<em>Frame Losses</em>)
          aufgetreten sind.
        </p>
      </div>
    </div>
  </div>

  <h1 class="section-break">3. Steckverbinder und Verkabelung</h1>
  <p>
    Die häufigste Ursache für plötzliche Verbindungsabbrüche ist eine mechanische Bewegung am Gehäusestecker
    oder am Netzwerkkabel. An QiTech-Maschinen kommen die beiden folgenden Buchsen-Varianten vor:
  </p>

  <div class="photo-grid">
    <div class="photo-card good">
      <img src="${GOOD_CONNECTOR_IMG}" alt="Empfohlener geschirmter Metall-RJ45-Steckverbinder" />
      <div class="photo-body">
        <span class="photo-badge good">Sehr zuverlässig</span>
        <div class="photo-title">Variante A — Buchse mit Metall-Innenführung</div>
        <p>
          Erkennbar am silbernen Metallgehäuse direkt an der RJ45-Öffnung. Diese Ausführung führt den Stecker
          besonders stabil und arbeitet im Dauerbetrieb sehr zuverlässig ohne Verbindungsabbrüche.
        </p>
      </div>
    </div>
    <div class="photo-card caution">
      <img src="${BAD_CONNECTOR_IMG}" alt="Alternative schwarze CAT.6-RJ45-Einbaubuchse" />
      <div class="photo-body">
        <span class="photo-badge caution">Bei Problemen Sitz prüfen</span>
        <div class="photo-title">Variante B — Schwarze „CAT.6“-Einbaubuchse</div>
        <p>
          Auch diese Ausführung sollte grundsätzlich zuverlässig funktionieren. Treten jedoch häufiger
          Verbindungsabbrüche auf, hilft es oft, Stecker und Buchse sauber nachzudrücken und das Kabel besser zu
          fixieren (Zugentlastung / gegen Vibration sichern).
        </p>
      </div>
    </div>
  </div>

  <h2>3.1 Kurze Sicht- und Sitzprüfung</h2>
  <ul>
    <li><strong>Stecker sauber einrasten:</strong> Den Netzwerkstecker fest einstecken, bis die Rastnase hörbar einrastet.</li>
    <li><strong>Kabel entlasten und fixieren:</strong> Darauf achten, dass kein Kabelgewicht seitlich am Stecker zieht — bei Bedarf das Kabel in Buchsennähe abstützen oder fixieren.</li>
    <li><strong>Stromversorgung prüfen:</strong> Sicherstellen, dass die betroffene Maschine eingeschaltet ist und die Status-LEDs leuchten.</li>
  </ul>

  <div class="callout good">
    <div class="callout-title">Austauschkonnektor benötigt?</div>
    Sollte es bei Variante B trotz sauberem Sitz und Fixierung weiterhin zu Verbindungsproblemen kommen,
    wenden Sie sich im Zweifel einfach an <strong>QiTech</strong> — wir stellen Ihnen gerne einen
    Austauschkonnektor zur Verfügung.
  </div>

  <h1 class="section-break">4. Diagnose-Logs exportieren und Support kontaktieren</h1>
  <p>
    Wenn eine Störung wiederholt auftritt oder die Ursache unklar ist, müssen Sie <strong>keine</strong>
    Diagramme auswerten oder technischen Werte prüfen. Exportieren Sie einfach die Diagnose-Logs und senden Sie
    die Datei direkt an den QiTech-Support.
  </p>

  <div class="ui-frame">
    <div class="ui-caption">So finden Sie den Log-Export am Bedienpanel</div>
    <div class="export-ui">
      <div class="tab-bar">
        <span class="tab-item">EtherCAT</span>
        <span class="tab-item">Machines</span>
        <span class="tab-item active">Troubleshoot</span>
        <span class="tab-item">Manual</span>
      </div>
      <span class="arrow">&rarr;</span>
      <span class="export-btn-mock">&#8681; Export Logs</span>
    </div>
  </div>

  <div class="step-grid">
    <div class="step-card">
      <div class="step-num">1</div>
      <div class="step-title">USB-Stick einstecken</div>
      <p>Stecken Sie einen USB-Stick am Bedienpanel an, damit das Log-Archiv direkt darauf gespeichert wird.</p>
    </div>
    <div class="step-card">
      <div class="step-num">2</div>
      <div class="step-title">„Export Logs“ antippen</div>
      <p>Öffnen Sie <span class="pill">Setup &rarr; Troubleshoot</span> und drücken Sie auf <span class="pill">Export Logs</span>. Warten Sie auf die Bestätigung.</p>
    </div>
    <div class="step-card">
      <div class="step-num">3</div>
      <div class="step-title">An QiTech senden</div>
      <p>Senden Sie die erzeugte Datei mit einer kurzen Info (welche Maschine und ungefährer Zeitpunkt) an den QiTech-Support.</p>
    </div>
  </div>

  <div class="callout">
    <div class="callout-title">Hilfreich für eine schnelle Lösung</div>
    Ein kurzes Handyfoto der angezeigten Meldung (oder des Steckverbinders an der betroffenen Maschine) zusammen
    mit dem exportierten Log-Archiv hilft unserem Support-Team, Ihnen besonders schnell weiterzuhelfen.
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
          <div style="width:100%;font-size:8px;color:#71717a;padding:0 15mm;display:flex;justify-content:space-between;font-family:sans-serif;">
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
