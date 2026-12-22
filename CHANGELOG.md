# `4.1.0`
_22.12.2026_

This release adds a database to QiTech Control. Machine data is now recorded for 30 days, so graphs can go back much further than the last hour and still have their data after a restart. The data is also no longer downsampled to one value per second. Every frame the backend sends is kept, which is about 32 values per second.

## New Machines
- [#1840](https://github.com/qitechgmbh/control/pull/1840) Added Aquapath V2, the 2026 variant without a heater in the left reservoir

## Database & Graphs
- [#1810](https://github.com/qitechgmbh/control/pull/1810), [#1884](https://github.com/qitechgmbh/control/pull/1884) Measurements, events and the system journal are now stored in a local ClickHouse database for 30 days, along with the full history of settings changes
- [#1810](https://github.com/qitechgmbh/control/pull/1810) Rebuilt the graphs with time windows of up to 30 days and better touch gestures for panning and zooming
- [#1810](https://github.com/qitechgmbh/control/pull/1810) Graph markers are now saved per machine in the database
- [#1810](https://github.com/qitechgmbh/control/pull/1810) Graphs can be exported as Excel, CSV or Parquet, with a selectable time range and resolution
- [#1810](https://github.com/qitechgmbh/control/pull/1810) Added a Database page to the setup. It shows how much storage the database uses and can export all recorded data

## Extruder V2 & V3
- [#1867](https://github.com/qitechgmbh/control/pull/1867) Clicking Extrude below the minimum extrusion temperature now shows which zones are too cold instead of an API error
- [#1817](https://github.com/qitechgmbh/control/pull/1817) Fixed presets only applying one of the three pressure PID gains

## Winder
- [#1841](https://github.com/qitechgmbh/control/pull/1841) The puller speed is now shown with 2 decimals and can be entered in 0.01 steps with the numpad

## General
- [#1817](https://github.com/qitechgmbh/control/pull/1817) Presets are now stored in a file with a backup, so they are no longer lost. Existing presets are carried over
- [#1817](https://github.com/qitechgmbh/control/pull/1817) Fixed imported presets losing their settings. Settings missing from a preset are now shown and filled in with the machine defaults
- [#1866](https://github.com/qitechgmbh/control/pull/1866) Installed versions on the update page now show their branch, release or commit again
- [#1810](https://github.com/qitechgmbh/control/pull/1810) Fixed the UI taking up to 30 seconds to connect to the backend after booting

## Operating System
- [#1854](https://github.com/qitechgmbh/control/pull/1854) Upgraded to NixOS 26.11
- [#1844](https://github.com/qitechgmbh/control/pull/1844) Added support for USB Wi-Fi dongles

## Dependencies
- [#1845](https://github.com/qitechgmbh/control/pull/1845) Update nixpkgs
- [#1836](https://github.com/qitechgmbh/control/pull/1836), [#1856](https://github.com/qitechgmbh/control/pull/1856), [#1858](https://github.com/qitechgmbh/control/pull/1858), [#1859](https://github.com/qitechgmbh/control/pull/1859), [#1861](https://github.com/qitechgmbh/control/pull/1861), [#1875](https://github.com/qitechgmbh/control/pull/1875), [#1881](https://github.com/qitechgmbh/control/pull/1881) Update home-manager
- [#1850](https://github.com/qitechgmbh/control/pull/1850) Update nixbuild/nix-quick-install-action to 36
- [#1851](https://github.com/qitechgmbh/control/pull/1851) Update cachix/cachix-action to 18
- [#1842](https://github.com/qitechgmbh/control/pull/1842) Update Rust & Electron dependencies
- [#1887](https://github.com/qitechgmbh/control/pull/1887) Fix vulnerable npm dependencies
- [#1827](https://github.com/qitechgmbh/control/pull/1827) Remove the unused i18next localization

**Full Changelog**: https://github.com/qitechgmbh/control/compare/4.0.2...4.1.0

# `4.0.2`
_30.11.2026_

## General
- [#1803](https://github.com/qitechgmbh/control/pull/1803) Manuals are now shown as PDFs (English and German) instead of Markdown. Added a manual for the Aquapath, and updated the manuals for the Extruder, Laser and Winder
- [#1798](https://github.com/qitechgmbh/control/pull/1798), [#1804](https://github.com/qitechgmbh/control/pull/1804) Skipped EtherCAT frames are now handled. The EtherCAT setup page shows frame loss statistics
- [#1806](https://github.com/qitechgmbh/control/pull/1806) The EtherCAT setup page now shows when the backend is searching for an EtherCAT interface and which interface it found
- The EtherCAT loop now uses io_uring with realtime optimizations enabled

## Operating System
- [#1816](https://github.com/qitechgmbh/control/pull/1816) CPU 3 is now reserved for the EtherCAT loop. Other processes run on CPUs 0-2. This reservation is lifted during updates so they run at full speed
- [#1807](https://github.com/qitechgmbh/control/pull/1807) Fixed the NixOS installer failing with a "bad superblock" error when the disk had been partitioned before. The installer now also checks its dependencies and shows clear errors when a partition or filesystem is missing

## Dependencies
- [#1769](https://github.com/qitechgmbh/control/pull/1769), [#1775](https://github.com/qitechgmbh/control/pull/1775), [#1787](https://github.com/qitechgmbh/control/pull/1787), [#1789](https://github.com/qitechgmbh/control/pull/1789), [#1791](https://github.com/qitechgmbh/control/pull/1791), [#1794](https://github.com/qitechgmbh/control/pull/1794), [#1796](https://github.com/qitechgmbh/control/pull/1796) Update nixpkgs
- [#1799](https://github.com/qitechgmbh/control/pull/1799) Update Rust & Electron dependencies (Electron 45.1.0, React 19.2.9, tokio 1.53.3) and fix vulnerable npm dependencies
- Update QiTech Framework and QiTech Lib

**Full Changelog**: https://github.com/qitechgmbh/control/compare/4.0.1...4.0.2

# `4.0.1`
_28.10.2026_

## General
- [#1736](https://github.com/qitechgmbh/control/pull/1736) Re-added the EtherCAT enabled toggle to the troubleshoot page. Switching it restarts the backend with EtherCAT turned on or off

## Dependencies
- [#1723](https://github.com/qitechgmbh/control/pull/1723), [#1727](https://github.com/qitechgmbh/control/pull/1727), [#1730](https://github.com/qitechgmbh/control/pull/1730), [#1732](https://github.com/qitechgmbh/control/pull/1732), [#1737](https://github.com/qitechgmbh/control/pull/1737), [#1739](https://github.com/qitechgmbh/control/pull/1739), [#1741](https://github.com/qitechgmbh/control/pull/1741), [#1744](https://github.com/qitechgmbh/control/pull/1744), [#1754](https://github.com/qitechgmbh/control/pull/1754), [#1756](https://github.com/qitechgmbh/control/pull/1756), [#1761](https://github.com/qitechgmbh/control/pull/1761) Update nixpkgs
- [#1722](https://github.com/qitechgmbh/control/pull/1722), [#1726](https://github.com/qitechgmbh/control/pull/1726), [#1743](https://github.com/qitechgmbh/control/pull/1743), [#1747](https://github.com/qitechgmbh/control/pull/1747), [#1757](https://github.com/qitechgmbh/control/pull/1757), [#1763](https://github.com/qitechgmbh/control/pull/1763) Update home-manager
- [#1734](https://github.com/qitechgmbh/control/pull/1734) Update actions/upload-artifact to 7.0.2
- [#1750](https://github.com/qitechgmbh/control/pull/1750) Update Electron dependencies and fix vulnerable npm dependencies

**Full Changelog**: https://github.com/qitechgmbh/control/compare/4.0.0...4.0.1

# `4.0.0`
_02.10.2026_

QiTech Control 4.0 is here. The backend has been rewritten from the ground up on top of the new QiTech Framework, which now owns the EtherCAT and Modbus runtime, machine lifecycle, and configuration.

## Breaking Changes
- **Laser**: The laser is no longer detected automatically. You will have to manually assign the Laser in the Setup -> ModBus RTU Tab where you define the specific port in which the laser has been plugged in.

## General
- Backend rebuilt on QiTech Framework and QiTech Lib. `qitech_control` has been rewritten, and `control-core`, `machine_implementations` and `utils` are replaced by `qitech_control` and `qitech_control_core`
- [#1639](https://github.com/qitechgmbh/control/pull/1639) Added Modbus RTU device discovery and a Modbus page in the setup to assign devices to serial ports
- [#1683](https://github.com/qitechgmbh/control/pull/1683) A popup now shows when an update is available
- Fixed flickering values in the frontend

## Winder
- The traverse can now dwell at each end for a configurable number of revolutions, set in the settings and saved in presets, which results in an overall cleaner winding.

## Dependencies
- [#1694](https://github.com/qitechgmbh/control/pull/1694), [#1699](https://github.com/qitechgmbh/control/pull/1699), [#1703](https://github.com/qitechgmbh/control/pull/1703), [#1713](https://github.com/qitechgmbh/control/pull/1713) Update nixpkgs
- [#1693](https://github.com/qitechgmbh/control/pull/1693) Update home-manager
- [#1701](https://github.com/qitechgmbh/control/pull/1701), [#1707](https://github.com/qitechgmbh/control/pull/1707), [#1708](https://github.com/qitechgmbh/control/pull/1708), [#1709](https://github.com/qitechgmbh/control/pull/1709), [#1710](https://github.com/qitechgmbh/control/pull/1710), [#1711](https://github.com/qitechgmbh/control/pull/1711), [#1712](https://github.com/qitechgmbh/control/pull/1712) Update Rust & Electron dependencies
- Fix vulnerable npm dependencies

## New Contributors
- [@lenisakalli](https://github.com/lenisakalli) made their first contribution in [#1697](https://github.com/qitechgmbh/control/pull/1697)

**Full Changelog**: https://github.com/qitechgmbh/control/compare/3.2.0...4.0.0

# `3.2.0`
_25.09.2026_

This release brings much better heating to the Extruder V2. The new Observer-PI algorithm accounts for the delay between the heater warming the metal and the temperature probe registering it, which makes heat-ups clean and stable with almost zero overshoot.

## Extruder V2
- [#1669](https://github.com/qitechgmbh/control/pull/1669) Improved heating with the new Observer-PI algorithm, now the default on Extruder V2. It compensates for temperature probe lag and includes anti-windup. The heating algorithm can be switched between Observer-PI and PID in the settings.

## Dependencies
- [#1676](https://github.com/qitechgmbh/control/pull/1676), [#1678](https://github.com/qitechgmbh/control/pull/1678), [#1686](https://github.com/qitechgmbh/control/pull/1686), [#1689](https://github.com/qitechgmbh/control/pull/1689) Update nixpkgs

**Full Changelog**: https://github.com/qitechgmbh/control/compare/3.1.0...3.2.0

# `3.1.0`
_18.09.2026_

## New Machines
- [#1538](https://github.com/qitechgmbh/control/pull/1538) Added Rewinder machine

## Extruder V2
- [#1672](https://github.com/qitechgmbh/control/pull/1672) Fixed wattage display

## Aquapath
- [#1507](https://github.com/qitechgmbh/control/pull/1507) Revised pump turn off logic when going to standby
- [#1534](https://github.com/qitechgmbh/control/pull/1534) Temperature target step changed to 1

## Laser
- [#1338](https://github.com/qitechgmbh/control/pull/1338) Added documentation as a manual tab
- [#1647](https://github.com/qitechgmbh/control/pull/1647) Fixed laser not working as a standalone machine

## General
- [#1503](https://github.com/qitechgmbh/control/pull/1503) Add eject option after exporting to USB
- [#1510](https://github.com/qitechgmbh/control/pull/1510) EEPROM assignment is now disabled when the device is not in PreOp
- [#1512](https://github.com/qitechgmbh/control/pull/1512), [#1519](https://github.com/qitechgmbh/control/pull/1519) Updated to Node.js 24 and Electron 43
- [#1550](https://github.com/qitechgmbh/control/pull/1550) Clearer error message when EtherCAT hardware for a machine is missing
- [#1551](https://github.com/qitechgmbh/control/pull/1551) Status badge can no longer overflow its tile
- [#1585](https://github.com/qitechgmbh/control/pull/1585) Added unassign button for EtherCAT terminals
- [#1649](https://github.com/qitechgmbh/control/pull/1649) Release candidates are now sorted after major releases in the update list
- [#1652](https://github.com/qitechgmbh/control/pull/1652) Fixed target line position in graphs

## CI & Nix
- [#1575](https://github.com/qitechgmbh/control/pull/1575) Add `cargo-clippy` to the Nix devShell
- [#1580](https://github.com/qitechgmbh/control/pull/1580) Introduce Cachix for faster updates
- [#1600](https://github.com/qitechgmbh/control/pull/1600) Add `aarch64-darwin` flake outputs

## Dependencies
- [#1501](https://github.com/qitechgmbh/control/pull/1501), [#1505](https://github.com/qitechgmbh/control/pull/1505), [#1514](https://github.com/qitechgmbh/control/pull/1514), [#1521](https://github.com/qitechgmbh/control/pull/1521), [#1532](https://github.com/qitechgmbh/control/pull/1532), [#1541](https://github.com/qitechgmbh/control/pull/1541), [#1544](https://github.com/qitechgmbh/control/pull/1544), [#1545](https://github.com/qitechgmbh/control/pull/1545), [#1565](https://github.com/qitechgmbh/control/pull/1565), [#1586](https://github.com/qitechgmbh/control/pull/1586), [#1593](https://github.com/qitechgmbh/control/pull/1593), [#1595](https://github.com/qitechgmbh/control/pull/1595), [#1613](https://github.com/qitechgmbh/control/pull/1613), [#1622](https://github.com/qitechgmbh/control/pull/1622), [#1624](https://github.com/qitechgmbh/control/pull/1624), [#1632](https://github.com/qitechgmbh/control/pull/1632), [#1636](https://github.com/qitechgmbh/control/pull/1636), [#1640](https://github.com/qitechgmbh/control/pull/1640), [#1644](https://github.com/qitechgmbh/control/pull/1644), [#1653](https://github.com/qitechgmbh/control/pull/1653), [#1658](https://github.com/qitechgmbh/control/pull/1658), [#1663](https://github.com/qitechgmbh/control/pull/1663), [#1670](https://github.com/qitechgmbh/control/pull/1670) Update nixpkgs
- [#1517](https://github.com/qitechgmbh/control/pull/1517), [#1518](https://github.com/qitechgmbh/control/pull/1518), [#1520](https://github.com/qitechgmbh/control/pull/1520), [#1523](https://github.com/qitechgmbh/control/pull/1523), [#1524](https://github.com/qitechgmbh/control/pull/1524), [#1557](https://github.com/qitechgmbh/control/pull/1557), [#1559](https://github.com/qitechgmbh/control/pull/1559), [#1561](https://github.com/qitechgmbh/control/pull/1561), [#1564](https://github.com/qitechgmbh/control/pull/1564), [#1566](https://github.com/qitechgmbh/control/pull/1566), [#1626](https://github.com/qitechgmbh/control/pull/1626), [#1627](https://github.com/qitechgmbh/control/pull/1627), [#1628](https://github.com/qitechgmbh/control/pull/1628), [#1629](https://github.com/qitechgmbh/control/pull/1629), [#1630](https://github.com/qitechgmbh/control/pull/1630), [#1631](https://github.com/qitechgmbh/control/pull/1631) Update Rust & Electron dependencies
- [#1522](https://github.com/qitechgmbh/control/pull/1522), [#1542](https://github.com/qitechgmbh/control/pull/1542), [#1607](https://github.com/qitechgmbh/control/pull/1607), [#1620](https://github.com/qitechgmbh/control/pull/1620), [#1643](https://github.com/qitechgmbh/control/pull/1643), [#1662](https://github.com/qitechgmbh/control/pull/1662), [#1666](https://github.com/qitechgmbh/control/pull/1666) Update home-manager
- [#1548](https://github.com/qitechgmbh/control/pull/1548), [#1578](https://github.com/qitechgmbh/control/pull/1578), [#1616](https://github.com/qitechgmbh/control/pull/1616), [#1634](https://github.com/qitechgmbh/control/pull/1634), [#1650](https://github.com/qitechgmbh/control/pull/1650) Fix vulnerable and deprecated dependencies

**Full Changelog**: https://github.com/qitechgmbh/control/compare/3.0.0...3.1.0

# `3.0.0`
_13.07.2026_

We are proud to release the new 3.0.0 of QiTech Control. Notably, it is the first version built on QiTech Lib, delivering gains in efficiency, performance, and stability. Across the board, this release focuses on behind-the-scenes enhancements that make the overall experience smoother and more reliable. But watch out, because there are some breaking changes!

## Breaking Changes
- **Winder**: Traverse limit presets are broken: the presets for traverse limits will be in the incorrect position when updating to version 3.0, necessitating recalibration of your spool presets.
- **Aquapath**: For certain customers, the left and right reservoirs may be swapped. If this occurs, please contact us.

## General
- [#1385](https://github.com/qitechgmbh/control/pull/1385) Remove dependency on token for retrieving update targets and changelogs
- [#1402](https://github.com/qitechgmbh/control/pull/1402) Switch to mailbox
- [#1405](https://github.com/qitechgmbh/control/pull/1405) Fixed machine hotplug
- [#1406](https://github.com/qitechgmbh/control/pull/1406) Die if ecat dead
- [#1422](https://github.com/qitechgmbh/control/pull/1422) Staging Improvements
- [#1453](https://github.com/qitechgmbh/control/pull/1453) Surface machine error to frontend
- [#1454](https://github.com/qitechgmbh/control/pull/1454) Remove metrics from control
- [#1451](https://github.com/qitechgmbh/control/pull/1451) Bug: missleading error message when no devices are detected
- [#1464](https://github.com/qitechgmbh/control/pull/1464) Adapted code to fit new ecat handle API
- [#1469](https://github.com/qitechgmbh/control/pull/1469) Drop control-core-derive
- [#1479](https://github.com/qitechgmbh/control/pull/1479) Improved machine connection feature
- [#1486](https://github.com/qitechgmbh/control/pull/1486) Make hotplug smarter
- [#1485](https://github.com/qitechgmbh/control/pull/1485) Increase mem heap to 4GB
- [#1488](https://github.com/qitechgmbh/control/pull/1488) Disable touch gestures
- [#1492](https://github.com/qitechgmbh/control/pull/1492) Interface permanently down
- [#1497](https://github.com/qitechgmbh/control/pull/1497) fetchWithRetry now detects permanent "unable to resolve" errors

## Winder
- [#1446](https://github.com/qitechgmbh/control/pull/1446) Fix init for winder, update to newest Lib Main commit
- [#1461](https://github.com/qitechgmbh/control/pull/1461) Change max dist between steps for winder to 50m

## Aquapath
- [#1462](https://github.com/qitechgmbh/control/pull/1462) Add a 5s grace period if the flow sensor registers no flow
- [#1467](https://github.com/qitechgmbh/control/pull/1467) Change Aquapath naming scheme

## Laser
- [#1484](https://github.com/qitechgmbh/control/pull/1484) Fix laser roundness display

**Full Changelog**: https://github.com/qitechgmbh/control/compare/2.17.0...3.0.0

# `2.17.0`
_26.05.2026_

## General
- [#1322](https://github.com/qitechgmbh/control/pull/1322) Update Rust & Electron dependencies
- [#1339](https://github.com/qitechgmbh/control/pull/1339) Bump axum from 0.8.8 to 0.8.9
- [#1340](https://github.com/qitechgmbh/control/pull/1340) Bump rand from 0.9.2 to 0.9.4
- [#1341](https://github.com/qitechgmbh/control/pull/1341) Bump libc from 0.2.183 to 0.2.186
- [#1346](https://github.com/qitechgmbh/control/pull/1346), [#1374](https://github.com/qitechgmbh/control/pull/1374) Update flake.lock (NixOS dependencies)
- [#1351](https://github.com/qitechgmbh/control/pull/1351) Rename `chstore` to `store` in `testMotorMessageHandler`
- [#1352](https://github.com/qitechgmbh/control/pull/1352) Fix typo: rename `wago8chDioTestMachineMessageHndler` → `wago8chDioTestMachineMessageHandler`
- [#1360](https://github.com/qitechgmbh/control/pull/1360) Added pre-commit hook and setup script
- [#1370](https://github.com/qitechgmbh/control/pull/1370) Added 24h journalctl export instead of since boot
- [#1378](https://github.com/qitechgmbh/control/pull/1378) Added missing machine identifiers for WAGO and test machines

## Aquapath V1
- [#1375](https://github.com/qitechgmbh/control/pull/1375) Added support for AS006 flow sensor

## Extruder
- [#1318](https://github.com/qitechgmbh/control/pull/1318) Make frequency step smaller and update manual
- [#1325](https://github.com/qitechgmbh/control/pull/1325) Updated renderValue precision for speed graphs to one decimal place for puller speed
- [#1329](https://github.com/qitechgmbh/control/pull/1329) Show decimal numbers for pressure and RPM in extruder control pages
- [#1330](https://github.com/qitechgmbh/control/pull/1330) Corrections in extruder manual

## Laser
- [#1328](https://github.com/qitechgmbh/control/pull/1328) Fixed graph buttons becoming unresponsive after 1 hour runtime

## Data Export
- [#1355](https://github.com/qitechgmbh/control/pull/1355) Added target values over time to Excel export

## UX
- [#1350](https://github.com/qitechgmbh/control/pull/1350) Fixed machines showing before subdevice initialization

# `2.16.0`
_04.05.2026_

## General
- [#1202](https://github.com/qitechgmbh/control/pull/1202) Added Abillity to search for Branches

## Laser
- [#1239](https://github.com/qitechgmbh/control/pull/1239) Improved Out of Spec Message Handling

## Extruder V2
- [#1133](https://github.com/qitechgmbh/control/pull/1133) Corrected RPM display
- [#1248](https://github.com/qitechgmbh/control/pull/1248) Added Automatic PID Tuning for Pressure Regulation Mode
- [#1311](https://github.com/qitechgmbh/control/pull/1311) Updated Manual

# `2.15.0`
_02.03.2026_

## General
- [#1161](https://github.com/qitechgmbh/control/pull/1161), [#1176](https://github.com/qitechgmbh/control/pull/1176),[#1149](https://github.com/qitechgmbh/control/pull/1149) Improved general system stability

- [#1103](https://github.com/qitechgmbh/control/pull/1103) Aquapath now functions in conjunction with other machines

- [#1146](https://github.com/qitechgmbh/control/pull/1146) Added password protection and HTTPS to API

- [#1136](https://github.com/qitechgmbh/control/pull/1136) Improved Machine Initialization

# `2.14.1`
_26.01.2026_

## Laser
-[#1079](https://github.com/qitechgmbh/control/pull/1079) Fixed Overflowing of buffer for Graphs causing crashes

# `2.14.0`
_22.01.2026_

## General 
- [#1040](https://github.com/qitechgmbh/control/pull/1040) Added API for reading Machine Data

# `2.13.0`
_07.01.2026_

## General
- [#925](https://github.com/qitechgmbh/control/pull/925) Switch to Setup when selected machine is disconnected
- [#937](https://github.com/qitechgmbh/control/pull/937) Added minimal Support for WAGO 
- [#945](https://github.com/qitechgmbh/control/pull/945) Improvements for On-Screen Keyboard usage in Ethercat Setup Page

## Extruder V3
- [#930](https://github.com/qitechgmbh/control/pull/930) Added Extruder V3

## Laser
- [#924](https://github.com/qitechgmbh/control/pull/924) Roundness is now displayed as a percentage
- [#885](https://github.com/qitechgmbh/control/pull/885) Added Min and Max Diameter
- [#849](https://github.com/qitechgmbh/control/pull/849) Added a Warning if Filament is out of Spec

## Aquapath
- [#976](https://github.com/qitechgmbh/control/pull/976) Improved Stability


# `2.12.0`
_17.11.2025_

## General
- [#847](https://github.com/qitechgmbh/control/pull/847) Improved discovery and initialization 
- [#859](https://github.com/qitechgmbh/control/pull/859) Improved update speed
- [#897](https://github.com/qitechgmbh/control/pull/897), [#899](https://github.com/qitechgmbh/control/pull/899), [#852](https://github.com/qitechgmbh/control/pull/852)  Improved system stability
- [#817](https://github.com/qitechgmbh/control/pull/817) Added an update bar

## Laser
- [#857](https://github.com/qitechgmbh/control/pull/857) Fixed potential issues with 2 Axis Laser

## Extruder V2
- [#881](https://github.com/qitechgmbh/control/pull/881) Extended Temperature PID Configuration


# `2.11.0`
_21.10.2025_

## General 
- [#829](https://github.com/qitechgmbh/control/pull/829), [#834](https://github.com/qitechgmbh/control/pull/834), Improved overall system stability

## Winder V2 
- [#840](https://github.com/qitechgmbh/control/pull/840) Added XL Winder option
- [#827](https://github.com/qitechgmbh/control/pull/827) Spool can now be run in reverse

## Extruder V2
- [#826](https://github.com/qitechgmbh/control/pull/826) Fine grained Temperature-PID configuration now possible


# `2.10.0`
_16.10.2025_

## Winder V2
- [#776](https://github.com/qitechgmbh/control/pull/776) Added explanation for padding in winder manual
- [#804](https://github.com/qitechgmbh/control/pull/804) Added gearbox conversion

## General 
- [#717](https://github.com/qitechgmbh/control/pull/717) Show from option for graphs added
- [#805](https://github.com/qitechgmbh/control/pull/805) Graphs run better now



# `2.9.1`
_10.10.2025_

## Winder V2
- [#796](https://github.com/qitechgmbh/control/pull/796) Winding in adaptive mode, while puller is in reverse mode is now possible

## General
- [#780](https://github.com/qitechgmbh/control/pull/780) Updates are faster now
- [#746](https://github.com/qitechgmbh/control/pull/746) Improved scrollbar styling for manuals

# `2.9.0`
_06.10.2025_

## Winder V2
- [#778](https://github.com/qitechgmbh/control/pull/778) Increased Winder Traverse Step size limit

## General
- [#725](https://github.com/qitechgmbh/control/pull/725) Improved troubleshooting and update page
- [#625](https://github.com/qitechgmbh/control/pull/625) Improved stability of Machine-Connections


# `2.8.0`
_30.09.2025_


## Laser V1
- [#741](https://github.com/qitechgmbh/control/pull/741) Added roundness measurement to two-axis Laser


## Winder V2
- [#745](https://github.com/qitechgmbh/control/pull/745), [#756](https://github.com/qitechgmbh/control/pull/756) improved Winder Frontend

## General
- [#447](https://github.com/qitechgmbh/control/pull/447) added AquaPath Machine




# `2.7.0`

_17.09.2025_

## Extruder V2

- [#695](https://github.com/qitechgmbh/control/pull/695) Pressure and Rpm Regulation properly switch again

## Winder V2

- [#727](https://github.com/qitechgmbh/control/pull/727) Removed estimated diameter

## Laser V1

- [#731](https://github.com/qitechgmbh/control/pull/731) Added Laser with two-axis measurements

## General

- [#679](https://github.com/qitechgmbh/control/pull/679),[#677](https://github.com/qitechgmbh/control/pull/677),[#698](https://github.com/qitechgmbh/control/pull/698), [#684](https://github.com/qitechgmbh/control/pull/684),[#706](https://github.com/qitechgmbh/control/pull/706) Greatly improved overall system latency and stability

- [#720](https://github.com/qitechgmbh/control/pull/720), [#686](https://github.com/qitechgmbh/control/pull/686) Improved User Interface

# `2.6.0`

_03.09.2025_

## Extruder V2

- [#658](https://github.com/qitechgmbh/control/pull/658) Added manual
- [#639](https://github.com/qitechgmbh/control/pull/639) Swapped order of screw speed regulation buttons

## Laser V1

- [#642](https://github.com/qitechgmbh/control/pull/642) Improved stability of laser connection

## General

- [#657](https://github.com/qitechgmbh/control/pull/657) Time frame for graphs is now remembered
- [#641](https://github.com/qitechgmbh/control/pull/641) Removed duplicate scrollbar from manuals

# `2.5.0`

_27.08.2025_

## Extruder V2

- [#595](https://github.com/qitechgmbh/control/pull/600) Simplified power graphs
- [#593](https://github.com/qitechgmbh/control/pull/599) Added identifiers for temperature sensors in temperature graph

## Winder V2

- [#598](https://github.com/qitechgmbh/control/pull/601) Images now load properly in the manual

## General

- [#540](https://github.com/qitechgmbh/control/pull/592) Improved readability of the presets
- [#591](https://github.com/qitechgmbh/control/pull/626) Significantly improved user interface performance and stability

# `2.4.0`

_14.08.2025_

## Winder V2

- [#550](https://github.com/qitechgmbh/control/pull/551) Can now reset wound distance while winding

## General

- [#568](https://github.com/qitechgmbh/control/pull/569),[#572](https://github.com/qitechgmbh/control/pull/572), [#574](https://github.com/qitechgmbh/control/pull/587) Improved EtherCAT performance
- [#588](https://github.com/qitechgmbh/control/pull/589) Improved frontend performance

# `2.3.0`

_06.08.2025_

## Extruder V2

- [#520](https://github.com/qitechgmbh/control/pull/523) added warning message incase inverter is overloaded
- [#501](https://github.com/qitechgmbh/control/pull/508) raised pressure limit of pressured PID mode for extruder
- [#519](https://github.com/qitechgmbh/control/pull/549) added total power consumption monitor and graphs for voltage,current and wattage of the motor

## Winder V2

- [#64](https://github.com/qitechgmbh/control/pull/504) added winder handbook

## Laser V1

- [#497](https://github.com/qitechgmbh/control/pull/498) improved diameter visualisation

## General

- [#62](https://github.com/qitechgmbh/control/pull/514),[#524](https://github.com/qitechgmbh/control/pull/528) added machine presets to load configurations
- [#526](https://github.com/qitechgmbh/control/pull/541) added import and export of presets

# `2.2.0`

_15.07.2025_

## Extruder V2

- [#455](https://github.com/qitechgmbh/control/pull/458), Greatly improved stability and precision of pressure-based regulation for the motor
- [#467](https://github.com/qitechgmbh/control/pull/468), [#448](https://github.com/qitechgmbh/control/pull/449), [#485](https://github.com/qitechgmbh/control/pull/486) Improved the Responsiveness for motor control and monitoring
- [#138](https://github.com/qitechgmbh/control/pull/495), Added a Warning in case the Pressure sensor is disconnected or incorrectly wired
- [#169](https://github.com/qitechgmbh/control/pull/492), Added a Confirmation Dialog when extruder has not reached 90% of target temperature

## Winder V2

- [#471](https://github.com/qitechgmbh/control/pull/480), Added a live value to track the pulled distance and the option of switching to a different Mode after a given distance.

## General

- [#121](https://github.com/qitechgmbh/control/pull/121), Use Linux realtime threads for EtherCAT and control loop (PREEMPT_RT)
- [#138](https://github.com/qitechgmbh/control/pull/495), Updated Quick Start Guide

# `2.1.0`

_30.06.2025_

## Extruder V2

- Intial Stable Release of **Extruder V2**

## Winder V2

- [#420](https://github.com/qitechgmbh/control/pull/429), [#401](https://github.com/qitechgmbh/control/pull/401) Add _Adaptive_ spool speed algorithm, the old algorithm is now called _Minmax_ ans tillavailable.
- [#427](https://github.com/qitechgmbh/control/pull/427) Add _Estimated Spool Diameter_ graph
- [#419](https://github.com/qitechgmbh/control/pull/419) Fix Issue where traverse won't work at low spool speed

## Laser V1

- Initial Stable Release of **Laser V1**

## HMI Panel

- [#339](https://github.com/qitechgmbh/control/pull/338) Don't go into sleep Mmde
- [#410](https://github.com/qitechgmbh/control/pull/410) Ship with Wireshark
- [#424](https://github.com/qitechgmbh/control/pull/424) Updates can be canceled

## General

- [#269](https://github.com/qitechgmbh/control/pull/269), [#370](https://github.com/qitechgmbh/control/pull/370) Improved performace of live values
- [#358](https://github.com/qitechgmbh/control/pull/358), [#343](https://github.com/qitechgmbh/control/pull/343), [#324](https://github.com/qitechgmbh/control/pull/324), [#390](https://github.com/qitechgmbh/control/pull/390), [#299](https://github.com/qitechgmbh/control/pull/299) Improved functionality for graphs
- [#405](https://github.com/qitechgmbh/control/pull/405) Remove weird color behaviour on tocuhscreens
- [#369](https://github.com/qitechgmbh/control/pull/369) More failsafe EtherCAT loop

# `2.0.1`

_10.06.2025_

# `2.0.0`

_10.06.2025_

## General

- Initial stable release of QiTech Control.

## Winder V2

- Initial stable release of **Winder V2**

## Features

- Stabilized **Winder V2**
