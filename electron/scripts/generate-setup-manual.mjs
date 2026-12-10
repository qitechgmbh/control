#!/usr/bin/env node
/**
 * Generates the official QiTech Control Setup & Troubleshooting Manuals (DE & EN)
 * in the V1.0 corporate layout and saves them to:
 *   electron/public/manuals/setup/de.pdf
 *   electron/public/manuals/setup/en.pdf
 *
 * Uses local Google Chrome / Chromium headless (`--print-to-pdf`) so Chrome embeds
 * real clickable PDF outlines (`getOutline()`) for the Electron PdfManual sidebar.
 *
 * Usage:
 *   node electron/scripts/generate-setup-manual.mjs
 */

import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, "../public/manuals/setup");
const ASSETS_DIR = path.resolve(__dirname, "assets/v1");

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fs.existsSync(bin)) {
      return bin;
    }
  }
  throw new Error(
    "No Chrome/Chromium binary found. Install chromium/google-chrome or set CHROME_PATH.",
  );
}

function loadAssetDataUri(filename, mime) {
  const fullPath = path.join(ASSETS_DIR, filename);
  const bytes = fs.readFileSync(fullPath);
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

const ASSETS = {
  logoHeader: loadAssetDataUri("qitech-logo-header.png", "image/png"),
  infoExclamation: loadAssetDataUri("info-exclamation.png", "image/png"),
  bannerRedDe: loadAssetDataUri("ui-banner-red-de.png", "image/png"),
  bannerRedEn: loadAssetDataUri("ui-banner-red-en.png", "image/png"),
  bannerGreenDe: loadAssetDataUri("ui-banner-green-de.png", "image/png"),
  bannerGreenEn: loadAssetDataUri("ui-banner-green-en.png", "image/png"),
  sidebarLinkLost: loadAssetDataUri("ui-sidebar-link-lost.png", "image/png"),
  troubleshoot: loadAssetDataUri("ui-troubleshoot.png", "image/png"),
  connectorTypeA: loadAssetDataUri("connector-type-a.jpg", "image/jpeg"),
  connectorTypeB: loadAssetDataUri("connector-type-b.jpg", "image/jpeg"),
};

const CSS = `
  @page {
    size: A4 portrait;
    margin: 0;
  }

  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  html,
  body {
    margin: 0;
    padding: 0;
    font-family: "Liberation Sans", Arial, Helvetica, sans-serif;
    font-size: 11pt;
    line-height: 1.42;
    color: #000000;
    background: #ffffff;
  }

  .sheet {
    position: relative;
    width: 210mm;
    height: 297mm;
    padding: 31mm 24.5mm 22mm 24.5mm;
    page-break-after: always;
    break-after: page;
    overflow: hidden;
  }

  .sheet:last-child {
    page-break-after: auto;
    break-after: auto;
  }

  .running-header {
    position: absolute;
    top: 11mm;
    left: 24.5mm;
    right: 24.5mm;
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    padding-bottom: 2.2mm;
    border-bottom: 0.9pt solid #595959;
  }

  .running-header-title {
    font-size: 19pt;
    font-weight: 400;
    color: #666666;
    line-height: 1;
    letter-spacing: -0.1pt;
  }

  .running-header-logo {
    height: 9.8mm;
    width: auto;
    display: block;
  }

  .page-num {
    position: absolute;
    bottom: 11.5mm;
    right: 24.5mm;
    font-size: 10.5pt;
    color: #000000;
  }

  /* Cover page */
  .cover-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    height: 100%;
    padding-top: 14mm;
  }

  .cover-doc-type {
    font-size: 28pt;
    font-weight: 700;
    line-height: 1.2;
    margin: 0;
  }

  .cover-version {
    font-size: 18pt;
    font-weight: 700;
    margin: 4mm 0 0 0;
  }

  .cover-product {
    font-size: 36pt;
    font-weight: 700;
    margin: 22mm 0 0 0;
    letter-spacing: -0.3pt;
  }

  .cover-subtitle {
    font-size: 15pt;
    font-weight: 400;
    line-height: 1.45;
    margin: 7mm 0 0 0;
  }

  .cover-address {
    margin-top: auto;
    padding-bottom: 28mm;
    font-size: 14pt;
    font-weight: 700;
    line-height: 1.5;
  }

  /* Headings: only h1/h2 are used for numbered chapters & sections so PDF outline stays exact */
  h1 {
    font-size: 14pt;
    font-weight: 400;
    margin: 0 0 4.5mm 0;
    line-height: 1.25;
  }

  h2 {
    font-size: 11pt;
    font-weight: 400;
    margin: 5.5mm 0 2.5mm 0;
    line-height: 1.3;
  }

  .toc-title {
    font-size: 14pt;
    font-weight: 400;
    margin: 0 0 4.5mm 0;
  }

  .toc {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 12mm;
  }

  .toc td {
    padding: 1.15mm 0;
    border: none;
    font-size: 10.8pt;
    vertical-align: baseline;
  }

  .toc tr.toc-l1 td {
    font-weight: 700;
  }

  .toc tr.toc-l2 td:first-child {
    padding-left: 6.5mm;
    font-weight: 400;
  }

  .toc td.toc-page {
    text-align: right;
    width: 12mm;
  }

  .preface-heading {
    font-size: 11pt;
    font-weight: 700;
    margin: 0 0 2mm 0;
  }

  p {
    margin: 0 0 3.5mm 0;
    text-align: justify;
    hyphens: auto;
  }

  p.left {
    text-align: left;
    hyphens: none;
  }

  .sub-bold {
    font-weight: 700;
    margin: 4mm 0 1.2mm 0;
  }

  /* Corporate tables matching V1.0 */
  table.corp {
    width: 100%;
    border-collapse: collapse;
    margin: 3.5mm 0 4.5mm 0;
    font-size: 10.2pt;
    line-height: 1.36;
  }

  table.corp th,
  table.corp td {
    border: 0.75pt solid #000000;
    padding: 2.4mm 2.8mm;
    vertical-align: top;
    text-align: left;
  }

  table.corp thead th {
    background: #a6a6a6;
    font-weight: 700;
    color: #000000;
  }

  table.corp tbody td:first-child {
    background: #d9d9d9;
  }

  table.corp tbody td.plain-first {
    background: #ffffff;
  }

  /* Notice with blue exclamation icon */
  .notice-row {
    display: flex;
    align-items: flex-start;
    gap: 5.5mm;
    margin: 4.5mm 0 5.5mm 0;
  }

  .notice-icon {
    width: 24mm;
    height: 24mm;
    flex-shrink: 0;
    margin-left: 1.5mm;
  }

  .notice-body-title {
    font-weight: 700;
    margin: 0 0 1.2mm 0;
  }

  /* UI screenshots */
  .ui-shot {
    width: 100%;
    height: auto;
    display: block;
    margin: 3.5mm 0 5mm 0;
  }

  /* Sidebar split block on page 5 */
  .sidebar-split {
    display: flex;
    align-items: flex-start;
    gap: 6mm;
    margin: 3mm 0 5.5mm 0;
  }

  .sidebar-shot {
    width: 40mm;
    height: auto;
    flex-shrink: 0;
    display: block;
  }

  .sidebar-text {
    flex: 1;
  }

  /* Bullet lists */
  ul.corp-list {
    margin: 2mm 0 4.5mm 0;
    padding-left: 6.5mm;
  }

  ul.corp-list li {
    margin-bottom: 1.8mm;
    text-align: left;
  }

  /* Inline Note row */
  .note-line {
    display: flex;
    gap: 3mm;
    align-items: flex-start;
    margin-top: 3mm;
    font-size: 10.3pt;
    line-height: 1.38;
  }

  .note-label {
    font-weight: 700;
    flex-shrink: 0;
    min-width: 15mm;
  }

  /* Connector comparison photos */
  .connector-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4mm;
    margin: 2.5mm 0 4mm 0;
  }

  .connector-card {
    position: relative;
    overflow: hidden;
  }

  .connector-card img {
    width: 100%;
    height: 46mm;
    object-fit: cover;
    display: block;
  }

  .connector-badge {
    position: absolute;
    top: 2.5mm;
    left: 2.5mm;
    background: rgba(255, 255, 255, 0.94);
    border: 0.9pt solid #000000;
    border-radius: 999px;
    padding: 0.6mm 2.8mm;
    font-size: 9.2pt;
    font-weight: 700;
    color: #000000;
    line-height: 1.3;
  }
`;

function renderPage({ headerTitle, pageNum, bodyHtml }) {
  return `
    <section class="sheet">
      <div class="running-header">
        <div class="running-header-title">${headerTitle}</div>
        <img class="running-header-logo" src="${ASSETS.logoHeader}" alt="QITECH" />
      </div>
      ${bodyHtml}
      ${pageNum ? `<div class="page-num">${pageNum}</div>` : ""}
    </section>
  `;
}

function buildHtml(lang) {
  const isDe = lang === "de";
  const headerTitle = isDe ? "Betriebsanleitung" : "Operating instructions";
  const docTitle = isDe
    ? "Betriebsanleitung QiTech Control – Verbindung, Steckverbinder und Support"
    : "Operating instructions QiTech Control – Connection, connectors and support";

  const pages = isDe
    ? [
        // Page 1: Cover
        {
          pageNum: null,
          bodyHtml: `
            <div class="cover-content">
              <div class="cover-doc-type">Betriebsanleitung</div>
              <div class="cover-version">V 1.0 Deutsch</div>
              <div class="cover-product">QiTech Control</div>
              <div class="cover-subtitle">
                Verbindungsstörungen, Steckverbinder<br />
                und Support
              </div>
              <div class="cover-address">
                QiTech Industries GmbH<br />
                Landwehrstraße 55<br />
                64293 Darmstadt
              </div>
            </div>
          `,
        },
        // Page 2: TOC & Vor dem Lesen
        {
          pageNum: 2,
          bodyHtml: `
            <div class="toc-title">Inhaltsverzeichnis</div>
            <table class="toc">
              <tr class="toc-l1"><td>1. Verhalten bei Verbindungsstörungen</td><td class="toc-page">3</td></tr>
              <tr class="toc-l2"><td>1.1 Automatischer sicherer Zustand</td><td class="toc-page">3</td></tr>
              <tr class="toc-l2"><td>1.2 Kurze und längere Unterbrechungen</td><td class="toc-page">3</td></tr>
              <tr class="toc-l1"><td>2. Meldungen und Wiederverbindung</td><td class="toc-page">4</td></tr>
              <tr class="toc-l2"><td>2.1 Warnmeldung bei gestörter Verbindung</td><td class="toc-page">4</td></tr>
              <tr class="toc-l2"><td>2.2 Meldung nach wiederhergestellter Verbindung</td><td class="toc-page">5</td></tr>
              <tr class="toc-l2"><td>2.3 Wiederverbindung nach mehr als 30 Sekunden</td><td class="toc-page">5</td></tr>
              <tr class="toc-l1"><td>3. Steckverbinder und Verkabelung</td><td class="toc-page">6</td></tr>
              <tr class="toc-l2"><td>3.1 Buchsentypen im Vergleich</td><td class="toc-page">6</td></tr>
              <tr class="toc-l2"><td>3.2 Sicht- und Sitzprüfung</td><td class="toc-page">6</td></tr>
              <tr class="toc-l1"><td>4. Fehlerbehebung</td><td class="toc-page">7</td></tr>
              <tr class="toc-l1"><td>5. Diagnose-Logs exportieren und Support kontaktieren</td><td class="toc-page">8</td></tr>
              <tr class="toc-l2"><td>5.1 Diagnose-Logs exportieren</td><td class="toc-page">8</td></tr>
              <tr class="toc-l2"><td>5.2 Support kontaktieren</td><td class="toc-page">8</td></tr>
            </table>

            <div class="preface-heading">Vor dem Lesen</div>
            <p>
              Dieses Dokument richtet sich an alle Personen, die mit QiTech-Maschinen arbeiten.
              Es beschreibt, wie die Maschinen auf Verbindungsstörungen reagieren, was die
              Meldungen auf dem Bildschirm bedeuten, worauf bei Steckverbindern zu achten ist und
              wie Diagnose-Logs für den QiTech-Support exportiert werden.
            </p>
            <p>
              Die Hinweise gelten für alle Maschinen, die über die QiTech Control-Software
              betrieben werden. Ergänzend gelten die Betriebsanleitungen der jeweiligen Maschine,
              insbesondere deren Sicherheitshinweise.
            </p>
          `,
        },
        // Page 3: Chapter 1
        {
          pageNum: 3,
          bodyHtml: `
            <h1>1. Verhalten bei Verbindungsstörungen</h1>
            <p>
              Die QiTech Control-Software überwacht die Verbindung zu jeder angeschlossenen
              Maschine laufend. Sehr kurze Störungen werden automatisch abgefangen, ohne den
              Betrieb zu unterbrechen. Dauert eine Unterbrechung länger, wechseln aktive Maschinen
              sofort in einen sicheren Zustand, um Material und Personen zu schützen.
            </p>

            <h2>1.1 Automatischer sicherer Zustand</h2>
            <p class="left">
              Die folgende Tabelle zeigt, in welchen Zustand die einzelnen Maschinen bei einer
              Verbindungsstörung wechseln.
            </p>
            <table class="corp">
              <thead>
                <tr>
                  <th style="width: 19%">Maschine</th>
                  <th style="width: 17%">Aktive Betriebsart</th>
                  <th style="width: 16%">Sicherer Zustand</th>
                  <th>Verhalten</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>QiTech Winder</td>
                  <td><em>Hold, Pull, Wind</em></td>
                  <td><em>Standby</em></td>
                  <td>Alle Antriebe stoppen sofort und schalten ab, damit sich kein Filament unkontrolliert aufwickelt oder reißt.</td>
                </tr>
                <tr>
                  <td>QiTech Extruder</td>
                  <td><em>Extrude</em></td>
                  <td><em>Heat</em></td>
                  <td>Der Schneckenantrieb stoppt sofort. Die Heizung wird weiter geregelt und hält die Schmelze warm.</td>
                </tr>
                <tr>
                  <td>QiTech Aquapath</td>
                  <td><em>Auto</em></td>
                  <td><em>Standby</em></td>
                  <td>Beide Kreisläufe pausieren sicher im Standby, bis sie bewusst neu gestartet werden.</td>
                </tr>
              </tbody>
            </table>

            <div class="notice-row">
              <img class="notice-icon" src="${ASSETS.infoExclamation}" alt="Hinweis" />
              <div>
                <div class="notice-body-title">Kein automatisches Wiederanlaufen</div>
                <p style="margin-bottom: 0">
                  Eine Maschine startet nach einer Störung niemals von selbst wieder. Sobald die
                  Verbindung wieder steht, prüfen Sie kurz die Maschine und starten Sie die
                  gewünschte Betriebsart manuell.
                </p>
              </div>
            </div>

            <h2>1.2 Kurze und längere Unterbrechungen</h2>
            <div class="sub-bold">Unterbrechung bis 30 Sekunden (Maschine bleibt eingeschaltet)</div>
            <p>
              Die Maschinen bleiben in der linken Seitenleiste sichtbar. Sobald das Kabel wieder
              richtig sitzt, verbindet sich das System automatisch, ohne dass die Software neu
              gestartet werden muss. Warten Sie auf die grüne Meldung
              <em>Verbindung wiederhergestellt</em> und starten Sie die Maschine anschließend
              manuell.
            </p>
            <div class="sub-bold">Unterbrechung länger als 30 Sekunden (oder Maschine ausgeschaltet)</div>
            <p>
              Die Steuerung beendet die Sitzung sauber und zeigt die betroffenen Maschinen in der
              Seitenleiste als <em>&lt;Maschine&gt; (Link Lost)</em> an. Die Verbindung lässt sich
              mit einem Klick wiederherstellen (siehe Abschnitt 2.3).
            </p>
          `,
        },
        // Page 4: Chapter 2 + 2.1
        {
          pageNum: 4,
          bodyHtml: `
            <h1>2. Meldungen und Wiederverbindung</h1>
            <p>
              Tritt eine Verbindungsstörung auf, erscheint oben im Bildschirm eine Meldung, die
              die Ursache und den nächsten Schritt beschreibt.
            </p>

            <h2>2.1 Warnmeldung bei gestörter Verbindung</h2>
            <p>
              Die rote Meldung zeigt an, dass die Verbindung gestört ist. Aktive Maschinen sind
              bereits in den sicheren Zustand gewechselt, der Maschinenstart ist gesperrt.
            </p>

            <img class="ui-shot" src="${ASSETS.bannerRedDe}" alt="Warnmeldung bei gestörter Verbindung" />

            <p class="left">Je nach Ursache wird eine der folgenden Störungen angezeigt:</p>
            <table class="corp">
              <thead>
                <tr>
                  <th style="width: 31%">Meldung</th>
                  <th>Bedeutung</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Link Drop (Kabel / Stecker)</td>
                  <td>Die physische Kabelverbindung wurde unterbrochen, z.&nbsp;B. durch einen lockeren Stecker, ein angestoßenes Kabel oder eine fehlende Stromversorgung an der Maschine.</td>
                </tr>
                <tr>
                  <td>Frame Losses (Verbindungsstörung)</td>
                  <td>Das Kabel war eingesteckt, aber Datenpakete auf der Leitung wurden gestört, z.&nbsp;B. durch einen unruhigen Steckkontakt oder äußere Störeinflüsse.</td>
                </tr>
              </tbody>
            </table>
          `,
        },
        // Page 5: 2.2 + 2.3
        {
          pageNum: 5,
          bodyHtml: `
            <h2 style="margin-top: 0">2.2 Meldung nach wiederhergestellter Verbindung</h2>
            <p>
              Steht die Verbindung wieder, erscheint die grüne Meldung
              <em>Verbindung wiederhergestellt</em>. Die Maschine kann jetzt manuell gestartet
              werden. Mit <em>Dismiss</em> wird die Meldung geschlossen.
            </p>

            <img class="ui-shot" src="${ASSETS.bannerGreenDe}" alt="Meldung Verbindung wiederhergestellt" />

            <h2>2.3 Wiederverbindung nach mehr als 30 Sekunden</h2>
            <div class="sidebar-split">
              <img class="sidebar-shot" src="${ASSETS.sidebarLinkLost}" alt="Seitenleiste Link Lost" />
              <div class="sidebar-text">
                <p>
                  War eine Maschine länger als 30 Sekunden getrennt, bleibt sie in der
                  Seitenleiste als <em>(Link Lost)</em> sichtbar. Gehen Sie wie folgt vor:
                </p>
                <ul class="corp-list">
                  <li>Kabel und Stromversorgung der Maschine prüfen</li>
                  <li>Einmal auf den Eintrag der Maschine in der Seitenleiste tippen oder in der Meldung <em>Reconnect</em> drücken</li>
                </ul>
              </div>
            </div>

            <div class="note-line">
              <div class="note-label">Hinweis:</div>
              <div>
                Unter <em>Setup &rarr; EtherCat</em> lässt sich bei Bedarf ablesen, ob
                Kabelabbrüche (<em>Link Drops</em>) oder kurzzeitige Leitungsstörungen
                (<em>Frame Losses</em>) aufgetreten sind.
              </div>
            </div>
          `,
        },
        // Page 6: Chapter 3 (Updated wording: multiple variants grouped into Type A & Type B)
        {
          pageNum: 6,
          bodyHtml: `
            <h1>3. Steckverbinder und Verkabelung</h1>
            <p>
              Die häufigste Ursache für plötzliche Verbindungsabbrüche ist eine mechanische
              Bewegung am Gehäusestecker oder am Netzwerkkabel. An QiTech-Maschinen kommen – je
              nach Baureihe – unterschiedliche RJ45-Einbaubuchsen zum Einsatz. Sie lassen sich
              grob in zwei Typen einteilen (Beispiele siehe A und B).
            </p>

            <h2>3.1 Buchsentypen im Vergleich</h2>
            <div class="connector-grid">
              <div class="connector-card">
                <img src="${ASSETS.connectorTypeA}" alt="Beispiel Typ A" />
                <div class="connector-badge">Beispiel Typ A</div>
              </div>
              <div class="connector-card">
                <img src="${ASSETS.connectorTypeB}" alt="Beispiel Typ B" />
                <div class="connector-badge">Beispiel Typ B</div>
              </div>
            </div>

            <table class="corp">
              <thead>
                <tr>
                  <th style="width: 13%">Typ</th>
                  <th style="width: 39%">Beispielhafte Ausführung</th>
                  <th>Hinweis</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Typ A</td>
                  <td>Buchsen mit Metall-Innenführung (z.&nbsp;B. erkennbar am silbernen Metallgehäuse direkt an der RJ45-Öffnung)</td>
                  <td>Ausführungen dieses Typs führen den Stecker besonders stabil und arbeiten im Dauerbetrieb sehr zuverlässig ohne Verbindungsabbrüche.</td>
                </tr>
                <tr>
                  <td>Typ B</td>
                  <td>Einfachere Kunststoff- / „CAT.6“-Einbaubuchsen (z.&nbsp;B. schwarze „CAT.6“-Einbaubuchse)</td>
                  <td>Funktionieren grundsätzlich ebenfalls zuverlässig, reagieren aber empfindlicher auf Bewegung oder Kabelzug. Treten häufiger Verbindungsabbrüche auf, Stecker und Buchse sauber nachdrücken, festen Sitz prüfen und das Kabel gegen Zug und Vibration sichern.</td>
                </tr>
              </tbody>
            </table>

            <h2>3.2 Sicht- und Sitzprüfung</h2>
            <p class="left">Prüfen Sie bei Verbindungsproblemen zuerst die folgenden Punkte:</p>
            <ul class="corp-list">
              <li><strong>Stecker einrasten:</strong> Den Netzwerkstecker fest einstecken, bis die Rastnase hörbar einrastet.</li>
              <li><strong>Kabel entlasten und fixieren:</strong> Darauf achten, dass kein Kabelgewicht seitlich am Stecker zieht. Das Kabel bei Bedarf in Buchsennähe abstützen oder fixieren.</li>
              <li><strong>Stromversorgung prüfen:</strong> Sicherstellen, dass die betroffene Maschine eingeschaltet ist und die Status-LEDs leuchten.</li>
            </ul>

            <div class="note-line">
              <div class="note-label">Hinweis:</div>
              <div>
                Kommt es bei einer Buchse vom Typ B trotz sauberem Sitz und Fixierung weiterhin
                zu Verbindungsproblemen, wenden Sie sich an die QiTech Industries GmbH. Wir
                stellen Ihnen gerne einen Austauschkonnektor zur Verfügung.
              </div>
            </div>
          `,
        },
        // Page 7: Chapter 4
        {
          pageNum: 7,
          bodyHtml: `
            <h1>4. Fehlerbehebung</h1>
            <p>
              Die folgende Tabelle gibt einen Überblick über typische Verbindungsfehler, ihre
              möglichen Ursachen und die empfohlenen Abhilfemaßnahmen. Kann ein Fehler mit den
              beschriebenen Maßnahmen nicht behoben werden, exportieren Sie die Diagnose-Logs und
              wenden Sie sich an den QiTech-Support (siehe Kapitel 5).
            </p>

            <table class="corp">
              <thead>
                <tr>
                  <th style="width: 31%">Fehler</th>
                  <th style="width: 32%">Mögliche Ursache</th>
                  <th>Abhilfe</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td rowspan="2">Rote Meldung <em>EtherCAT Link Drop</em></td>
                  <td>Stecker locker oder Kabel angestoßen</td>
                  <td>Stecker fest einstecken, bis er hörbar einrastet; danach <em>Reconnect</em> drücken</td>
                </tr>
                <tr>
                  <td class="plain-first">Keine Stromversorgung an der Maschine</td>
                  <td>Prüfen, ob die Maschine eingeschaltet ist und die Status-LEDs leuchten</td>
                </tr>
                <tr>
                  <td>Unter <em>Setup &rarr; EtherCat</em> werden <em>Frame Losses</em> angezeigt</td>
                  <td>Unruhiger Steckkontakt oder äußere Störeinflüsse</td>
                  <td>Stecker nachdrücken, Kabel entlasten und in Buchsennähe fixieren</td>
                </tr>
                <tr>
                  <td>Wiederholte Abbrüche an Buchsentyp B</td>
                  <td>Stecker sitzt nicht dauerhaft fest in der Buchse</td>
                  <td>Sitz und Fixierung prüfen; bei anhaltenden Problemen Austauschkonnektor bei QiTech anfordern</td>
                </tr>
                <tr>
                  <td>Maschine erscheint als <em>(Link Lost)</em></td>
                  <td>Unterbrechung länger als 30 Sekunden oder Maschine ausgeschaltet</td>
                  <td>Kabel und Stromversorgung prüfen, dann Eintrag in der Seitenleiste antippen</td>
                </tr>
                <tr>
                  <td>Maschine läuft nach der Wiederverbindung nicht weiter</td>
                  <td>Kein Fehler: Maschinen starten nach einer Störung nie automatisch</td>
                  <td>Maschine prüfen und die gewünschte Betriebsart manuell starten</td>
                </tr>
                <tr>
                  <td>Störung tritt wiederholt auf oder Ursache ist unklar</td>
                  <td>&ndash;</td>
                  <td>Diagnose-Logs exportieren und an den QiTech-Support senden</td>
                </tr>
              </tbody>
            </table>
          `,
        },
        // Page 8: Chapter 5
        {
          pageNum: 8,
          bodyHtml: `
            <h1>5. Diagnose-Logs exportieren und Support kontaktieren</h1>
            <p>
              Wenn eine Störung wiederholt auftritt oder die Ursache unklar ist, müssen Sie keine
              Diagramme auswerten oder technischen Werte prüfen. Exportieren Sie die Diagnose-Logs
              und senden Sie die Datei direkt an den QiTech-Support.
            </p>

            <h2>5.1 Diagnose-Logs exportieren</h2>
            <p class="left">
              Der Log-Export befindet sich am Bedienpanel unter
              <em>Setup &rarr; Troubleshoot</em>.
            </p>

            <img class="ui-shot" src="${ASSETS.troubleshoot}" alt="Setup Troubleshoot Log-Export" />

            <p class="left">Um die Logs zu exportieren, gehen Sie wie folgt vor:</p>
            <ul class="corp-list">
              <li>USB-Stick am Bedienpanel einstecken, damit das Log-Archiv direkt darauf gespeichert wird</li>
              <li><em>Setup &rarr; Troubleshoot</em> öffnen und die Schaltfläche <em>Export Backend Service Logs</em> drücken</li>
              <li>Auf die Bestätigung warten und den USB-Stick abziehen</li>
            </ul>

            <h2>5.2 Support kontaktieren</h2>
            <p>
              Senden Sie die erzeugte Datei an den QiTech-Support und geben Sie kurz an, welche
              Maschine betroffen war und wann die Störung ungefähr aufgetreten ist.
            </p>

            <div class="note-line">
              <div class="note-label">Hinweis:</div>
              <div>
                Ein Handyfoto der angezeigten Meldung oder des Steckverbinders an der betroffenen
                Maschine hilft dem Support-Team zusätzlich, Ihnen schnell weiterzuhelfen.
              </div>
            </div>
          `,
        },
      ]
    : [
        // Page 1: Cover (EN)
        {
          pageNum: null,
          bodyHtml: `
            <div class="cover-content">
              <div class="cover-doc-type">Operating instructions</div>
              <div class="cover-version">V 1.0 English</div>
              <div class="cover-product">QiTech Control</div>
              <div class="cover-subtitle">
                Connection interruptions, connectors<br />
                and support
              </div>
              <div class="cover-address">
                QiTech Industries GmbH<br />
                Landwehrstraße 55<br />
                64293 Darmstadt
              </div>
            </div>
          `,
        },
        // Page 2: TOC & Before you read (EN)
        {
          pageNum: 2,
          bodyHtml: `
            <div class="toc-title">Table of contents</div>
            <table class="toc">
              <tr class="toc-l1"><td>1. Behavior on connection loss</td><td class="toc-page">3</td></tr>
              <tr class="toc-l2"><td>1.1 Automatic safe state</td><td class="toc-page">3</td></tr>
              <tr class="toc-l2"><td>1.2 Short and long interruptions</td><td class="toc-page">3</td></tr>
              <tr class="toc-l1"><td>2. Messages and reconnecting</td><td class="toc-page">4</td></tr>
              <tr class="toc-l2"><td>2.1 Warning message on connection loss</td><td class="toc-page">4</td></tr>
              <tr class="toc-l2"><td>2.2 Message after the connection is restored</td><td class="toc-page">5</td></tr>
              <tr class="toc-l2"><td>2.3 Reconnecting after more than 30 seconds</td><td class="toc-page">5</td></tr>
              <tr class="toc-l1"><td>3. Connectors and cabling</td><td class="toc-page">6</td></tr>
              <tr class="toc-l2"><td>3.1 Connector types compared</td><td class="toc-page">6</td></tr>
              <tr class="toc-l2"><td>3.2 Visual and fit check</td><td class="toc-page">6</td></tr>
              <tr class="toc-l1"><td>4. Troubleshooting</td><td class="toc-page">7</td></tr>
              <tr class="toc-l1"><td>5. Exporting diagnostic logs and contacting support</td><td class="toc-page">8</td></tr>
              <tr class="toc-l2"><td>5.1 Exporting diagnostic logs</td><td class="toc-page">8</td></tr>
              <tr class="toc-l2"><td>5.2 Contacting support</td><td class="toc-page">8</td></tr>
            </table>

            <div class="preface-heading">Before you read</div>
            <p>
              This document is intended for everyone working with QiTech machines. It describes
              how the machines react to connection interruptions, what the on-screen messages
              mean, what to look out for on connectors and how to export diagnostic logs for
              QiTech Support.
            </p>
            <p>
              The information applies to all machines operated with the QiTech Control software.
              The operating instructions of the respective machine, in particular their safety
              instructions, also apply.
            </p>
          `,
        },
        // Page 3: Chapter 1 (EN)
        {
          pageNum: 3,
          bodyHtml: `
            <h1>1. Behavior on connection loss</h1>
            <p>
              The QiTech Control software continuously monitors the connection to every attached
              machine. Very brief disturbances are absorbed automatically without interrupting
              production. If an interruption lasts longer, active machines immediately switch to a
              safe state to protect material and users.
            </p>

            <h2>1.1 Automatic safe state</h2>
            <p class="left">
              The following table shows which state each machine switches to when the connection
              is interrupted.
            </p>
            <table class="corp">
              <thead>
                <tr>
                  <th style="width: 19%">Machine</th>
                  <th style="width: 17%">Active mode</th>
                  <th style="width: 16%">Safe state</th>
                  <th>Behavior</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>QiTech Winder</td>
                  <td><em>Hold, Pull, Wind</em></td>
                  <td><em>Standby</em></td>
                  <td>All drives stop and switch off immediately so the filament cannot wrap or snap uncontrolled.</td>
                </tr>
                <tr>
                  <td>QiTech Extruder</td>
                  <td><em>Extrude</em></td>
                  <td><em>Heat</em></td>
                  <td>The screw motor stops immediately. Heating stays controlled to keep the melt ready.</td>
                </tr>
                <tr>
                  <td>QiTech Aquapath</td>
                  <td><em>Auto</em></td>
                  <td><em>Standby</em></td>
                  <td>Both cooling loops pause safely in Standby until they are restarted manually.</td>
                </tr>
              </tbody>
            </table>

            <div class="notice-row">
              <img class="notice-icon" src="${ASSETS.infoExclamation}" alt="Notice" />
              <div>
                <div class="notice-body-title">No automatic restart</div>
                <p style="margin-bottom: 0">
                  A machine never starts moving or extruding on its own after a connection
                  interruption. Once the connection is stable again, check the machine and restart
                  the desired mode manually.
                </p>
              </div>
            </div>

            <h2>1.2 Short and long interruptions</h2>
            <div class="sub-bold">Interruption of up to 30 seconds (machine stays powered on)</div>
            <p>
              The machines remain visible in the left sidebar. As soon as the cable is seated
              again, the system reconnects automatically without restarting the software. Wait for
              the green <em>Connection Restored</em> message and then start the machine manually.
            </p>
            <div class="sub-bold">Interruption longer than 30 seconds (or machine powered off)</div>
            <p>
              The control software ends the session cleanly and marks the affected machines in the
              sidebar as <em>&lt;Machine&gt; (Link Lost)</em>. The connection can be
              re-established with a single tap (see section 2.3).
            </p>
          `,
        },
        // Page 4: Chapter 2 + 2.1 (EN)
        {
          pageNum: 4,
          bodyHtml: `
            <h1>2. Messages and reconnecting</h1>
            <p>
              When a connection issue occurs, a message appears at the top of the screen
              describing the cause and the next step.
            </p>

            <h2>2.1 Warning message on connection loss</h2>
            <p>
              The red message indicates that the connection is interrupted. Active machines have
              already switched to their safe state and machine start is locked.
            </p>

            <img class="ui-shot" src="${ASSETS.bannerRedEn}" alt="Warning message on connection loss" />

            <p class="left">Depending on the cause, one of the following faults is shown:</p>
            <table class="corp">
              <thead>
                <tr>
                  <th style="width: 31%">Message</th>
                  <th>Meaning</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Link Drop (cable / connector)</td>
                  <td>The physical cable connection was interrupted, for example by a loose plug, a bumped cable or missing power at the machine.</td>
                </tr>
                <tr>
                  <td>Frame Losses</td>
                  <td>The cable stayed plugged in, but data packets on the line were disturbed, for example by an unstable connector or electrical interference.</td>
                </tr>
              </tbody>
            </table>
          `,
        },
        // Page 5: 2.2 + 2.3 (EN)
        {
          pageNum: 5,
          bodyHtml: `
            <h2 style="margin-top: 0">2.2 Message after the connection is restored</h2>
            <p>
              Once the connection is back, the green <em>Connection Restored</em> message appears.
              The machine can now be started manually. Press <em>Dismiss</em> to close the message.
            </p>

            <img class="ui-shot" src="${ASSETS.bannerGreenEn}" alt="Connection restored message" />

            <h2>2.3 Reconnecting after more than 30 seconds</h2>
            <div class="sidebar-split">
              <img class="sidebar-shot" src="${ASSETS.sidebarLinkLost}" alt="Sidebar Link Lost" />
              <div class="sidebar-text">
                <p>
                  If a machine was disconnected for more than 30 seconds, it stays visible in the
                  sidebar as <em>(Link Lost)</em>. Proceed as follows:
                </p>
                <ul class="corp-list">
                  <li>Check the machine&rsquo;s cable and power supply</li>
                  <li>Tap the machine entry in the sidebar once, or press <em>Reconnect</em> in the message</li>
                </ul>
              </div>
            </div>

            <div class="note-line">
              <div class="note-label">Note:</div>
              <div>
                Under <em>Setup &rarr; EtherCat</em> you can see whether cable interruptions
                (<em>Link Drops</em>) or short line disturbances (<em>Frame Losses</em>) have
                occurred.
              </div>
            </div>
          `,
        },
        // Page 6: Chapter 3 (EN)
        {
          pageNum: 6,
          bodyHtml: `
            <h1>3. Connectors and cabling</h1>
            <p>
              Most unexpected connection interruptions are caused by mechanical movement at the
              panel connector or the network cable. Depending on the machine revision, different
              RJ45 panel sockets are used on QiTech machines. They can generally be grouped into
              two types (examples shown as A and B).
            </p>

            <h2>3.1 Connector types compared</h2>
            <div class="connector-grid">
              <div class="connector-card">
                <img src="${ASSETS.connectorTypeA}" alt="Type A example" />
                <div class="connector-badge">Example Type A</div>
              </div>
              <div class="connector-card">
                <img src="${ASSETS.connectorTypeB}" alt="Type B example" />
                <div class="connector-badge">Example Type B</div>
              </div>
            </div>

            <table class="corp">
              <thead>
                <tr>
                  <th style="width: 13%">Type</th>
                  <th style="width: 39%">Typical design</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Type A</td>
                  <td>Sockets with metal inner guide (e.g. recognizable by the silver metal housing directly around the RJ45 opening)</td>
                  <td>Variants of this type hold the plug very firmly and run reliably without connection interruptions in continuous operation.</td>
                </tr>
                <tr>
                  <td>Type B</td>
                  <td>Simpler plastic / &ldquo;CAT.6&rdquo; panel couplers (e.g. black &ldquo;CAT.6&rdquo; panel coupler)</td>
                  <td>Generally work reliably as well, but are more sensitive to movement or cable tension. If interruptions occur repeatedly, firmly reseat the plug, verify a stable fit, and secure the cable against tension and vibration.</td>
                </tr>
              </tbody>
            </table>

            <h2>3.2 Visual and fit check</h2>
            <p class="left">If connection problems occur, check the following points first:</p>
            <ul class="corp-list">
              <li><strong>Seat the plug firmly:</strong> Press the network plug in until the latch clicks audibly.</li>
              <li><strong>Relieve and secure the cable:</strong> Make sure the weight of the cable does not pull sideways on the plug. If necessary, support or fix the cable close to the socket.</li>
              <li><strong>Check the power supply:</strong> Make sure the affected machine is switched on and its status LEDs are lit.</li>
            </ul>

            <div class="note-line">
              <div class="note-label">Note:</div>
              <div>
                If a Type B socket continues to cause connection problems despite correct seating
                and strain relief, please contact QiTech Industries GmbH. We will gladly provide a
                replacement connector.
              </div>
            </div>
          `,
        },
        // Page 7: Chapter 4 (EN)
        {
          pageNum: 7,
          bodyHtml: `
            <h1>4. Troubleshooting</h1>
            <p>
              The following table gives an overview of typical connection faults, their possible
              causes and the recommended remedies. If a fault cannot be resolved with the measures
              described, export the diagnostic logs and contact QiTech Support (see chapter 5).
            </p>

            <table class="corp">
              <thead>
                <tr>
                  <th style="width: 31%">Fault</th>
                  <th style="width: 32%">Possible cause</th>
                  <th>Remedy</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td rowspan="2">Red <em>EtherCAT Link Drop</em> message</td>
                  <td>Loose plug or bumped cable</td>
                  <td>Push the plug in until it clicks audibly, then press <em>Reconnect</em></td>
                </tr>
                <tr>
                  <td class="plain-first">No power at the machine</td>
                  <td>Check that the machine is switched on and its status LEDs are lit</td>
                </tr>
                <tr>
                  <td><em>Frame Losses</em> shown under <em>Setup &rarr; EtherCat</em></td>
                  <td>Unstable connector contact or electrical interference</td>
                  <td>Reseat the plug, relieve the cable and fix it close to the socket</td>
                </tr>
                <tr>
                  <td>Repeated interruptions on a Type B socket</td>
                  <td>Plug does not stay firmly seated in the socket</td>
                  <td>Check seating and strain relief; if problems persist, request a replacement connector from QiTech</td>
                </tr>
                <tr>
                  <td>Machine shown as <em>(Link Lost)</em></td>
                  <td>Interruption longer than 30 seconds or machine powered off</td>
                  <td>Check cable and power supply, then tap the entry in the sidebar</td>
                </tr>
                <tr>
                  <td>Machine does not continue after reconnecting</td>
                  <td>Not a fault: machines never restart automatically after an interruption</td>
                  <td>Check the machine and start the desired mode manually</td>
                </tr>
                <tr>
                  <td>Fault occurs repeatedly or cause is unclear</td>
                  <td>&ndash;</td>
                  <td>Export the diagnostic logs and send them to QiTech Support</td>
                </tr>
              </tbody>
            </table>
          `,
        },
        // Page 8: Chapter 5 (EN)
        {
          pageNum: 8,
          bodyHtml: `
            <h1>5. Exporting diagnostic logs and contacting support</h1>
            <p>
              If a problem keeps recurring or the cause is unclear, you do not need to inspect
              graphs or check technical values yourself. Export the diagnostic logs and send the
              file directly to QiTech Support.
            </p>

            <h2>5.1 Exporting diagnostic logs</h2>
            <p class="left">
              The log export is located on the control panel under
              <em>Setup &rarr; Troubleshoot</em>.
            </p>

            <img class="ui-shot" src="${ASSETS.troubleshoot}" alt="Setup Troubleshoot log export" />

            <p class="left">To export the logs, proceed as follows:</p>
            <ul class="corp-list">
              <li>Plug a USB flash drive into the control panel so the log archive is saved directly onto it</li>
              <li>Open <em>Setup &rarr; Troubleshoot</em> and press <em>Export Backend Service Logs</em></li>
              <li>Wait for the confirmation message and remove the USB flash drive</li>
            </ul>

            <h2>5.2 Contacting support</h2>
            <p>
              Send the saved file to QiTech Support together with a short note on which machine
              was affected and approximately when the fault occurred.
            </p>

            <div class="note-line">
              <div class="note-label">Note:</div>
              <div>
                A quick photo of the on-screen message or of the connector on the affected machine
                also helps the support team resolve your issue quickly.
              </div>
            </div>
          `,
        },
      ];

  const sheetsHtml = pages
    .map((p) =>
      renderPage({ headerTitle, pageNum: p.pageNum, bodyHtml: p.bodyHtml }),
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <title>${docTitle}</title>
  <style>${CSS}</style>
</head>
<body>
  ${sheetsHtml}
</body>
</html>`;
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    return await chromium.launch({
      headless: true,
      executablePath: findChromeBinary(),
    });
  }
}

async function generateManuals() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await launchBrowser();
  try {
    for (const lang of ["de", "en"]) {
      const page = await browser.newPage();
      await page.setContent(buildHtml(lang), { waitUntil: "load" });
      const outPath = path.join(OUT_DIR, `${lang}.pdf`);
      await page.pdf({
        path: outPath,
        preferCSSPageSize: true,
        printBackground: true,
        outline: true,
        tagged: true,
      });
      await page.close();
      const stat = fs.statSync(outPath);
      console.log(`Generated ${outPath} (${Math.round(stat.size / 1024)} KB)`);
    }
  } finally {
    await browser.close();
  }
}

await generateManuals();
