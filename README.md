<p align="center">
  <img src="docs/readme/header.png" alt="QiTech Framework: direct electronics control from any PC, no PLC required" width="100%">
</p>

<h1 align="center">Next-Gen Machine Software</h1>

<p align="center">
  <a href="https://github.com/qitechgmbh/control/stargazers"><img src="https://img.shields.io/badge/framework%20stars-300%2B-FFB600?style=flat" alt="QiTech Framework stars: 300+"></a>
  <a href="https://www.youtube.com/@qitechde"><img src="https://img.shields.io/badge/youtube%20views-5M%2B-e36209?style=flat" alt="5M+ YouTube views"></a>
  <img src="https://img.shields.io/badge/machines-100%2B%20in%20field-e36209?style=flat" alt="100+ machines in the field">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-LGPL-2da44e?style=flat" alt="License: LGPL"></a>
</p>

<p align="center">
  <b>Realtime up to 80 µs · Free &amp; Open Source · Linux &amp; Rust · Vendor Independent</b>
</p>

<p align="center">
  <a href="#architecture">Architecture</a> ·
  <a href="#use-cases">Use cases</a> ·
  <a href="#qitech-control-repo-overview-tech-stack-ui">QiTech Control Repo Overview</a> ·
  <a href="https://github.com/qitechgmbh/control/wiki">Wiki Control</a>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://youtu.be/r_BWuO5jOdU"><img src="docs/readme/video-wago-overview.jpg" alt="Overview: software and company"></a><br>
      <b><a href="https://youtu.be/r_BWuO5jOdU">Overview: software and company</a></b><br>
      <sub>Framework explainer and use cases, with WAGO</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://youtu.be/cj_RBrrf20A"><img src="docs/readme/video-pilz-safety.jpg" alt="Overview: safety and testing"></a><br>
      <b><a href="https://youtu.be/cj_RBrrf20A">Overview: safety and testing</a></b><br>
      <sub>Full line demo and machine safety, with PILZ</sub>
    </td>
  </tr>
</table>

## Architecture

<p align="center">
  <img src="docs/readme/architecture.png" alt="QiTech Framework architecture: qitech_control, qitech_core and qitech_lib, two use cases, on top of I/O modules from any vendor" width="100%">
</p>

Our framework is modular. This repo, QiTech Control, holds the UI and business logic of our own [QiTech machines](https://www.youtube.com/watch?v=-oit9mrCWc4) as a demo. You can clone this or give it to your agents as a reference.

**Use case A: Clone everything**<br>
For your machines, put your UI and business logic in your own repo, for example `companyxy_control`, on top of [`qitech_core`](https://github.com/qitechgmbh/qitech_framework) (legacy name: `qitech_framework`).

**Use case B: Drivers only**<br>
Use only [`qitech_lib`](https://github.com/qitechgmbh/qitech_lib) for direct electronics control, as a drop-in replacement for your PLC.

<table>
  <tr>
    <td width="50%" valign="top">
            <a href="https://youtu.be/KwC9g2Vn_Lc"><img src="docs/readme/video-library-explainer.jpg" alt="QiTech Library explained"></a><br>
      <b><a href="https://youtu.be/KwC9g2Vn_Lc">QiTech Library explained</a></b><br>
      <sub>Open source EtherCAT from a mini PC to WAGO, Beckhoff, PILZ</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://youtu.be/J2gglHAIqac"><img src="docs/readme/video-why-ethercat.jpg" alt="Why EtherCAT?"></a><br>
      <b><a href="https://youtu.be/J2gglHAIqac">Why EtherCAT?</a></b><br>
      <sub>Fieldbus basics, protocol comparison, Rust in practice</sub>
    </td>
  </tr>
</table>

---

## Use cases

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://www.youtube.com/watch?v=qS72euexgFE"><img src="docs/readme/usecase-bottlecap-sorter.jpg" alt="AI image recognition + automation"></a><br>
      <b><a href="https://www.youtube.com/watch?v=qS72euexgFE">AI image recognition + automation</a></b><br>
      <sub>Camera, AI model and EtherCAT I/O in one machine</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://www.youtube.com/watch?v=-oit9mrCWc4"><img src="docs/readme/usecase-filament-line.jpg" alt="Full QiTech extrusion line"></a><br>
      <b><a href="https://www.youtube.com/watch?v=-oit9mrCWc4">Full QiTech extrusion line</a></b><br>
      <sub>Extruder, cooling, laser and winder in one UI</sub>
    </td>
  </tr>
</table>

---

## QiTech Control repo: Overview, Tech stack, UI

This repo contains the UI and business logic of all QiTech machines, as a reference. Our lines use Beckhoff and WAGO modules and Modbus RTU devices. For safety we only use PILZ safety relays, without any safety logic in software.

Clone it, or give it to your agents as a reference.

### Tech stack

**Backend:** Rust on [`qitech_core`](https://github.com/qitechgmbh/qitech_framework) (legacy name: `qitech_framework`) and [`qitech_lib`](https://github.com/qitechgmbh/qitech_lib), [axum](https://docs.rs/axum/latest/axum/) for the REST API, [Socket.IO](https://socket.io/) for real-time communication<br>
**Frontend:** [Electron](https://www.electronjs.org/) + [React](https://react.dev/) with [shadcn/ui](https://ui.shadcn.com/) components and [Tailwind](https://tailwindcss.com/) styling<br>
**OS:** `/nixos`, custom Linux with realtime kernel, reproducible builds

### UI

<table>
  <tr>
    <th width="25%">EtherCAT detection</th>
    <th width="25%">Machines</th>
    <th width="25%">Updates</th>
    <th width="25%">Troubleshooting</th>
  </tr>
  <tr>
    <td><img src="docs/readme/ui-ethercat.jpg" alt="EtherCAT detection"></td>
    <td><img src="docs/readme/ui-machines.jpg" alt="Machines"></td>
    <td><img src="docs/readme/ui-update.jpg" alt="Updates"></td>
    <td><img src="docs/readme/ui-troubleshoot.jpg" alt="Troubleshooting"></td>
  </tr>
  <tr>
    <th>Machine control</th>
    <th>Graphs</th>
    <th>Configuration</th>
    <th>Presets</th>
  </tr>
  <tr>
    <td><img src="docs/readme/ui-control.jpg" alt="Machine control"></td>
    <td><img src="docs/readme/ui-graphs.jpg" alt="Graphs"></td>
    <td><img src="docs/readme/ui-config.jpg" alt="Configuration"></td>
    <td><img src="docs/readme/ui-presets.jpg" alt="Presets"></td>
  </tr>
</table>

Try it in your browser: [control.qitech.de](https://control.qitech.de/)

## Documentation

**[Full QiTech Control documentation in our wiki](https://github.com/qitechgmbh/control/wiki)**<br>
Find all explainers and resources in our wiki on GitHub.

## Contributing

Issues and pull requests are welcome. New terminal driver, new machine, better docs: all of it counts. Read [Contributing](https://github.com/qitechgmbh/control/wiki) in the wiki first. Questions or ideas? [Open an issue](https://github.com/qitechgmbh/control/issues).

## Paid add-on modules

<table>
  <tr>
    <th width="50%">CRA: Cyber Resilience Act</th>
    <th width="50%">Functional Safety</th>
  </tr>
  <tr>
    <td valign="top">
      We are building paid CRA services: compliance work for machine builders who run QiTech.<br><br>
      We are also working on TÜV-verified, compliant update modules with public key infrastructure, admin roles and 2FA for all machines. This matters most if you ship many machines into the EU.
    </td>
    <td valign="top">
      QiTech Framework does not run safety logic. Safety comes from autonomous safety modules from WAGO or Beckhoff, or from external PILZ safety PLCs.<br><br>
      We are building <code>qitech_safety_lib</code>: drivers and diagnostics for all safety modules. It will be source-available under a commercial license.
    </td>
  </tr>
</table>

## License

LGPL, whole repo. Use it in commercial machines, keep your machine code closed if you want, share changes to the library. Details in [LICENSE](LICENSE).

---

<p align="center">
  <a href="https://www.qitech.de">qitech.de</a> ·
  <a href="https://www.youtube.com/@qitechde">QiTech YouTube</a> ·
  <!-- TODO: add the link of the QiTech Software YouTube channel -->
  <a href="#">QiTech Software YouTube</a>
</p>

<p align="center"><sub>Made with ❤️ by QiTech in Darmstadt, Germany</sub></p>
