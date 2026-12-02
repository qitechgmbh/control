import { createRoute, Outlet } from "@tanstack/react-router";
import { RootRoute } from "./__root";
import React from "react";
import { z } from "zod";

import { ChooseVersionPage } from "@/setup/ChooseVersionPage";
import { githubSourceSchema } from "@/setup/GithubSourceDialog";
import { SidebarLayout } from "@/components/SidebarLayout";
import { SetupPage } from "@/setup/SetupPage";
import { EthercatPage } from "@/setup/EthercatPage";
import { ModbusPage } from "@/setup/ModbusPage";
import { MachinesPage } from "@/setup/MachinesPage";
import { ChangelogPage } from "@/setup/ChangelogPage";
import { TroubleshootPage } from "@/setup/Troubleshoot";
import { UpdateExecutePage } from "@/setup/UpdateExecutePage";

import { Winder2Page } from "@/machines/winder/winder2/Winder2Page";
import { Winder2ControlPage } from "@/machines/winder/winder2/Winder2ControlPage";
import { Winder2ManualPage } from "@/machines/winder/winder2/Winder2Manual";
import { Winder2SettingPage } from "@/machines/winder/winder2/Winder2Settings";
import { Winder2GraphsPage } from "@/machines/winder/winder2/Winder2Graphs";
import { Winder2PresetsPage } from "@/machines/winder/winder2/Winder2PresetsPage";

import { Winder2_7031Page } from "@/machines/winder/winder2_7031/Winder2Page";
import { Winder2_7031ControlPage } from "@/machines/winder/winder2_7031/Winder2_7031_ControlPage";
import { Winder2_7031ManualPage } from "@/machines/winder/winder2_7031/Winder2_7031_Manual";
import { Winder2_7031SettingPage } from "@/machines/winder/winder2_7031/Winder2_7031_Settings";
import { Winder2_7031GraphsPage } from "@/machines/winder/winder2_7031/Winder2_7031_Graphs";
import { Winder2_7031PresetsPage } from "@/machines/winder/winder2_7031/Winder2_7031_PresetsPage";

import { RewinderControlPage } from "@/machines/winder/rewinder/RewinderControlPage";
import { RewinderGraphsPage } from "@/machines/winder/rewinder/RewinderGraphs";
import { RewinderPage } from "@/machines/winder/rewinder/RewinderPage";
import { RewinderPresetsPage } from "@/machines/winder/rewinder/RewinderPresetsPage";
import { RewinderSettingsPage } from "@/machines/winder/rewinder/RewinderSettings";

import { Extruder2Page } from "@/machines/extruder/extruder2/Extruder2Page";
import { Extruder2ControlPage } from "@/machines/extruder/extruder2/Extruder2ControlPage";
import { Extruder2SettingsPage } from "@/machines/extruder/extruder2/Extruder2Settings";
import { ExtruderV2ManualPage } from "@/machines/extruder/extruder2/Extruder2Manual";
import { Extruder2GraphsPage } from "@/machines/extruder/extruder2/Extruder2Graph";
import { Extruder2PresetsPage } from "@/machines/extruder/extruder2/Extruder2PresetsPage";

import { Extruder3Page } from "@/machines/extruder/extruder3/Extruder3Page";
import { Extruder3ControlPage } from "@/machines/extruder/extruder3/Extruder3ControlPage";
import { Extruder3SettingsPage } from "@/machines/extruder/extruder3/Extruder3Settings";
import { ExtruderV3ManualPage } from "@/machines/extruder/extruder3/Extruder3Manual";
import { Extruder3GraphsPage } from "@/machines/extruder/extruder3/Extruder3Graph";
import { Extruder3PresetsPage } from "@/machines/extruder/extruder3/Extruder3PresetsPage";

import { Buffer1ControlPage } from "@/machines/buffer/buffer1/Buffer1ControlPage";
import { Buffer1Page } from "@/machines/buffer/buffer1/Buffer1Page";
import { Buffer1SettingsPage } from "@/machines/buffer/buffer1/Buffer1Settings";

import { Laser1ControlPage } from "@/machines/laser/laser1/Laser1ControlPage";
import { Laser1GraphsPage } from "@/machines/laser/laser1/Laser1Graph";
import { Laser1Page } from "@/machines/laser/laser1/Laser1Page";
import { Laser1PresetsPage } from "@/machines/laser/laser1/Laser1PresetsPage";
import { Laser1SettingsPage } from "@/machines/laser/laser1/Laser1SettingsPage";

import { WagoSerialPage } from "@/machines/wago_serial/WagoSerialPage";
import { WagoSerialControlPage } from "@/machines/wago_serial/WagoSerialControlPage";

import { Mock1ControlPage } from "@/machines/minimal_machines/mock/mock1/Mock1ControlPage";
import { Mock1GraphPage } from "@/machines/minimal_machines/mock/mock1/Mock1Graph";
import { Mock1Page } from "@/machines/minimal_machines/mock/mock1/Mock1Page";
import { Mock1PresetsPage } from "@/machines/minimal_machines/mock/mock1/Mock1PresetsPage";

import { AquapathControlPage } from "@/machines/aquapath/AquapathControlPage";
import { AquapathPage } from "@/machines/aquapath/AquapathPage";
import { AquapathGraphPage } from "@/machines/aquapath/AquapathGraph";
import { AquapathSettingsPage } from "@/machines/aquapath/AquapathSettings";
import { AquapathManualPage } from "@/machines/aquapath/AquapathManual";
import {
  dualHeatedAquapath,
  singleHeatedAquapath,
} from "@/machines/aquapath/variants";

import { TestMachinePage } from "@/machines/minimal_machines/testmachine/TestMachinePage";
import { TestMachineControlPage } from "@/machines/minimal_machines/testmachine/TestMachineControlPage";

import { TestMachineStepperPage } from "@/machines/minimal_machines/testmachinestepper/TestMachineStepperPage";
import { TestMachineStepperControlPage } from "@/machines/minimal_machines/testmachinestepper/TestMachineStepperControlPage";
import { AnalogInputTestMachine } from "@/machines/minimal_machines/analoginputtestmachine/AnalogInputTestMachinePage";
import { AnalogInputTestMachineControl } from "@/machines/minimal_machines/analoginputtestmachine/AnalogInputTestMachineControlPage";
import { WagoAiTestMachine } from "@/machines/minimal_machines/wagoaitestmachine/WagoAiTestMachinePage";
import { WagoAiTestMachineControl } from "@/machines/minimal_machines/wagoaitestmachine/WagoAiTestMachineControlPage";

import { DigitalInputTestMachinePage } from "@/machines/minimal_machines/digitalinputtestmachine/DigitalInputTestMachinePage";
import { DigitalInputTestMachineControlPage } from "@/machines/minimal_machines/digitalinputtestmachine/DigitalInputTestMachineControlPage";

import { IP20TestMachinePage } from "@/machines/minimal_machines/ip20testmachine/IP20TestMachinePage";
import { IP20TestMachineControlPage } from "@/machines/minimal_machines/ip20testmachine/IP20TestMachineControlPage";
import { TestMotorPage } from "@/machines/minimal_machines/motor_test_machine/TestMotorPage";
import { TestMotorControlPage } from "@/machines/minimal_machines/motor_test_machine/TestMotorControlPage";

import { WagoPower1Page } from "@/machines/wago_power/wago_power1/WagoPower1Page";
import { WagoPower1ControlPage } from "@/machines/wago_power/wago_power1/WagoPower1ControlPage";
import { WagoDoTestMachinePage } from "@/machines/minimal_machines/wagodotestmachine/WagoDoTestMachinePage";
import { WagoDoTestMachineControlPage } from "@/machines/minimal_machines/wagodotestmachine/WagoDoTestMachineControlPage";
import { Wago750_531MachinePage } from "@/machines/minimal_machines/wago750531machine/Wago750_531MachinePage";
import { Wago750_531MachineControlPage } from "@/machines/minimal_machines/wago750531machine/Wago750_531MachineControlPage";
import { Wago8chDioTestMachinePage } from "@/machines/minimal_machines/wago8chdiotestmachine/wago8chDioTestMachinePage";
import { Wago8chDioTestMachineControlRoute } from "@/machines/minimal_machines/wago8chdiotestmachine/wago8chDioTestMachineControlPage";
import { Wago750_501TestMachinePage } from "@/machines/minimal_machines/wago750501testmachine/Wago750_501TestMachinePage";
import { Wago750_501TestMachineControlPage } from "@/machines/minimal_machines/wago750501testmachine/Wago750_501TestMachineControlPage";
import { Wago750430DiMachinePage } from "@/machines/minimal_machines/wago750430dimachine/Wago750430DiMachinePage";
import { Wago750430DiMachineControlPage } from "@/machines/minimal_machines/wago750430dimachine/Wago750430DiMachineControlPage";
import { Wago750_553MachinePage } from "@/machines/minimal_machines/wago750553machine/Wago750_553MachinePage";
import { Wago750_553MachineControlPage } from "@/machines/minimal_machines/wago750553machine/Wago750_553MachineControlPage";

import { Wago750460MachinePage } from "@/machines/minimal_machines/wago750460machine/Wago750460MachinePage";
import { Wago750460MachineControlPage } from "@/machines/minimal_machines/wago750460machine/Wago750460MachineControlPage";

import { BottlecapsTestMachinePage } from "@/machines/minimal_machines/bottlecaps_test_machine/BottlecapsTestMachinePage";
import { BottlecapsTestMachineControlPage } from "@/machines/minimal_machines/bottlecaps_test_machine/BottlecapsTestMachineControlPage";
import { Laser1ManualPage } from "@/machines/laser/laser1/Laser1Manual";

// make a route tree like this
// _mainNavigation/machines/winder2/$serial/control
// _mainNavigation/configuration/a
// _mainNavigation/configuration/b
// the mainNavigation has a custom layout
// the winder2 winder2 and configuration also have a custom layout
// the leaf routes are just pages
export const testMachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "testmachine/$serial",
  component: () => <TestMachinePage />,
});

export const wago8chDioTestMachineRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "wago8chdiotestmachine/$serial",
  component: () => <Wago8chDioTestMachinePage />,
});

export const wago8chDioTestMachineControlRoute = createRoute({
  getParentRoute: () => wago8chDioTestMachineRoute,
  path: "control",
  component: () => <Wago8chDioTestMachineControlRoute />,
});

export const wago750430DiMachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "wago750430dimachine/$serial",
  component: () => <Wago750430DiMachinePage />,
});

export const wago750430DiMachineControlRoute = createRoute({
  getParentRoute: () => wago750430DiMachineSerialRoute,
  path: "control",
  component: () => <Wago750430DiMachineControlPage />,
});

export const wago750460MachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "wago750460machine/$serial",
  component: () => <Wago750460MachinePage />,
});

export const wago750460MachineControlRoute = createRoute({
  getParentRoute: () => wago750460MachineSerialRoute,
  path: "control",
  component: () => <Wago750460MachineControlPage />,
});

export const wago750_553MachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "wago750553machine/$serial",
  component: () => <Wago750_553MachinePage />,
});

export const wago750_553MachineControlRoute = createRoute({
  getParentRoute: () => wago750_553MachineSerialRoute,
  path: "control",
  component: () => <Wago750_553MachineControlPage />,
});

// Leaf route: control page
export const testMachineControlRoute = createRoute({
  getParentRoute: () => testMachineSerialRoute,
  path: "control",
  component: () => <TestMachineControlPage />,
});

export const analogInputTestMachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "analogInputTestMachine/$serial",
  component: () => <AnalogInputTestMachine />,
});

export const analogInputTestMachineControlRoute = createRoute({
  getParentRoute: () => analogInputTestMachineSerialRoute,
  path: "control",
  component: () => <AnalogInputTestMachineControl />,
});

export const wagoAiTestMachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "wagoaitestmachine/$serial",
  component: () => <WagoAiTestMachine />,
});

export const wagoAiTestMachineControlRoute = createRoute({
  getParentRoute: () => wagoAiTestMachineSerialRoute,
  path: "control",
  component: () => <WagoAiTestMachineControl />,
});

export const digitalInputTestMachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "digitalInputTestMachine/$serial",
  component: () => <DigitalInputTestMachinePage />,
});

export const digitalInputTestMachineControlRoute = createRoute({
  getParentRoute: () => digitalInputTestMachineSerialRoute,
  path: "control",
  component: () => <DigitalInputTestMachineControlPage />,
});

export const ip20TestMachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "ip20testmachine/$serial",
  component: () => <IP20TestMachinePage />,
});

export const ip20TestMachineControlRoute = createRoute({
  getParentRoute: () => ip20TestMachineSerialRoute,
  path: "control",
  component: () => <IP20TestMachineControlPage />,
});

export const testMotorSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "testmotor/$serial",
  component: () => <TestMotorPage />,
});

export const testMotorControlRoute = createRoute({
  getParentRoute: () => testMotorSerialRoute,
  path: "control",
  component: () => <TestMotorControlPage />,
});

export const testMachineStepperSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "testmachinestepper/$serial",
  component: () => <TestMachineStepperPage />,
});

export const testMachineStepperControlRoute = createRoute({
  getParentRoute: () => testMachineStepperSerialRoute,
  path: "control",
  component: () => <TestMachineStepperControlPage />,
});

// Leaf route: control page
export const sidebarRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "_sidebar",
  component: () => <SidebarLayout />,
});

export const machinesRoute = createRoute({
  getParentRoute: () => sidebarRoute,
  path: "machines",
});

export const extruder2Route = createRoute({
  getParentRoute: () => machinesRoute,
  path: "extruder2/$serial",
  component: () => <Extruder2Page />,
});

export const extruder2ControlRoute = createRoute({
  getParentRoute: () => extruder2Route,
  path: "control",
  component: () => <Extruder2ControlPage />,
});

export const extruder2SettingsRoute = createRoute({
  getParentRoute: () => extruder2Route,
  path: "settings",
  component: () => <Extruder2SettingsPage />,
});

export const extruder2ManualRoute = createRoute({
  getParentRoute: () => extruder2Route,
  path: "manual",
  component: () => <ExtruderV2ManualPage />,
});

export const extruder2GraphsRoute = createRoute({
  getParentRoute: () => extruder2Route,
  path: "graphs",
  component: () => <Extruder2GraphsPage />,
});

export const extruder2PresetsRoute = createRoute({
  getParentRoute: () => extruder2Route,
  path: "presets",
  component: () => <Extruder2PresetsPage />,
});

export const extruder3Route = createRoute({
  getParentRoute: () => machinesRoute,
  path: "extruder3/$serial",
  component: () => <Extruder3Page />,
});

export const extruder3ControlRoute = createRoute({
  getParentRoute: () => extruder3Route,
  path: "control",
  component: () => <Extruder3ControlPage />,
});

export const extruder3SettingsRoute = createRoute({
  getParentRoute: () => extruder3Route,
  path: "settings",
  component: () => <Extruder3SettingsPage />,
});

export const extruder3ManualRoute = createRoute({
  getParentRoute: () => extruder3Route,
  path: "manual",
  component: () => <ExtruderV3ManualPage />,
});

export const extruder3GraphsRoute = createRoute({
  getParentRoute: () => extruder3Route,
  path: "graphs",
  component: () => <Extruder3GraphsPage />,
});

export const extruder3PresetsRoute = createRoute({
  getParentRoute: () => extruder3Route,
  path: "presets",
  component: () => <Extruder3PresetsPage />,
});

export const winder2SerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "winder2/$serial",
  component: () => <Winder2Page />,
});

export const winder2_7031SerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "winder2_7031/$serial",
  component: () => <Winder2_7031Page />,
});

export const winder2_7031ControlRoute = createRoute({
  getParentRoute: () => winder2_7031SerialRoute,
  path: "control",
  component: () => <Winder2_7031ControlPage />,
});

export const winder2_7031ManualRoute = createRoute({
  getParentRoute: () => winder2_7031SerialRoute,
  path: "manual",
  component: () => <Winder2_7031ManualPage />,
});

export const winder2_7031SettingsRoute = createRoute({
  getParentRoute: () => winder2_7031SerialRoute,
  path: "settings",
  component: () => <Winder2_7031SettingPage />,
});

export const winder2_7031GraphsRoute = createRoute({
  getParentRoute: () => winder2_7031SerialRoute,
  path: "graphs",
  component: () => <Winder2_7031GraphsPage />,
});

export const winder2_7031PresetsRoute = createRoute({
  getParentRoute: () => winder2_7031SerialRoute,
  path: "presets",
  component: () => <Winder2_7031PresetsPage />,
});

export const rewinderSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "rewinder/$serial",
  component: () => <RewinderPage />,
});

export const rewinderControlRoute = createRoute({
  getParentRoute: () => rewinderSerialRoute,
  path: "control",
  component: () => <RewinderControlPage />,
});

export const rewinderSettingsRoute = createRoute({
  getParentRoute: () => rewinderSerialRoute,
  path: "settings",
  component: () => <RewinderSettingsPage />,
});

export const rewinderGraphsRoute = createRoute({
  getParentRoute: () => rewinderSerialRoute,
  path: "graphs",
  component: () => <RewinderGraphsPage />,
});

export const rewinderPresetsRoute = createRoute({
  getParentRoute: () => rewinderSerialRoute,
  path: "presets",
  component: () => <RewinderPresetsPage />,
});

export const winder2ControlRoute = createRoute({
  getParentRoute: () => winder2SerialRoute,
  path: "control",
  component: () => <Winder2ControlPage />,
});

export const winder2ManualRoute = createRoute({
  getParentRoute: () => winder2SerialRoute,
  path: "manual",
  component: () => <Winder2ManualPage />,
});

export const winder2SettingsRoute = createRoute({
  getParentRoute: () => winder2SerialRoute,
  path: "settings",
  component: () => <Winder2SettingPage />,
});

export const winder2GraphsRoute = createRoute({
  getParentRoute: () => winder2SerialRoute,
  path: "graphs",
  component: () => <Winder2GraphsPage />,
});

export const winder2PresetsRoute = createRoute({
  getParentRoute: () => winder2SerialRoute,
  path: "presets",
  component: () => <Winder2PresetsPage />,
});

export const laser1SerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "laser1/$serial",
  component: () => <Laser1Page />,
});

export const laser1ControlRoute = createRoute({
  getParentRoute: () => laser1SerialRoute,
  path: "control",
  component: () => <Laser1ControlPage />,
});

export const laser1ManualRoute = createRoute({
  getParentRoute: () => laser1SerialRoute,
  path: "manual",
  component: () => <Laser1ManualPage />,
});

export const laser1GraphsRoute = createRoute({
  getParentRoute: () => laser1SerialRoute,
  path: "graphs",
  component: () => <Laser1GraphsPage />,
});

export const laser1PresetsRoute = createRoute({
  getParentRoute: () => laser1SerialRoute,
  path: "presets",
  component: () => <Laser1PresetsPage />,
});

export const laser1SettingsRoute = createRoute({
  getParentRoute: () => laser1SerialRoute,
  path: "settings",
  component: () => <Laser1SettingsPage />,
});

export const mock1SerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "mock1/$serial",
  component: () => <Mock1Page />,
});

export const mock1ControlRoute = createRoute({
  getParentRoute: () => mock1SerialRoute,
  path: "control",
  component: () => <Mock1ControlPage />,
});

export const mock1GraphRoute = createRoute({
  getParentRoute: () => mock1SerialRoute,
  path: "graph",
  component: () => <Mock1GraphPage />,
});

export const buffer1SerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "buffer1/$serial",
  component: () => <Buffer1Page />,
});

export const buffer1ControlRoute = createRoute({
  getParentRoute: () => buffer1SerialRoute,
  path: "control",
  component: () => <Buffer1ControlPage />,
});

export const mock1PresetsRoute = createRoute({
  getParentRoute: () => mock1SerialRoute,
  path: "presets",
  component: () => <Mock1PresetsPage />,
});

export const aquapathDualHeatedSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "aquapath1/$serial",
  component: () => <AquapathPage variant={dualHeatedAquapath} />,
});

export const aquapathDualHeatedGraphRoute = createRoute({
  getParentRoute: () => aquapathDualHeatedSerialRoute,
  path: "graph",
  component: () => <AquapathGraphPage variant={dualHeatedAquapath} />,
});

export const aquapathDualHeatedControlRoute = createRoute({
  getParentRoute: () => aquapathDualHeatedSerialRoute,
  path: "control",
  component: () => <AquapathControlPage variant={dualHeatedAquapath} />,
});

export const aquapathDualHeatedSettingsRoute = createRoute({
  getParentRoute: () => aquapathDualHeatedSerialRoute,
  path: "settings",
  component: () => <AquapathSettingsPage variant={dualHeatedAquapath} />,
});

export const aquapathDualHeatedManualRoute = createRoute({
  getParentRoute: () => aquapathDualHeatedSerialRoute,
  path: "manual",
  component: () => <AquapathManualPage />,
});

export const aquapathSingleHeatedSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "aquapath2/$serial",
  component: () => <AquapathPage variant={singleHeatedAquapath} />,
});

export const aquapathSingleHeatedGraphRoute = createRoute({
  getParentRoute: () => aquapathSingleHeatedSerialRoute,
  path: "graph",
  component: () => <AquapathGraphPage variant={singleHeatedAquapath} />,
});

export const aquapathSingleHeatedControlRoute = createRoute({
  getParentRoute: () => aquapathSingleHeatedSerialRoute,
  path: "control",
  component: () => <AquapathControlPage variant={singleHeatedAquapath} />,
});

export const aquapathSingleHeatedSettingsRoute = createRoute({
  getParentRoute: () => aquapathSingleHeatedSerialRoute,
  path: "settings",
  component: () => <AquapathSettingsPage variant={singleHeatedAquapath} />,
});

export const aquapathSingleHeatedManualRoute = createRoute({
  getParentRoute: () => aquapathSingleHeatedSerialRoute,
  path: "manual",
  component: () => <AquapathManualPage />,
});

export const buffer1SettingsRoute = createRoute({
  getParentRoute: () => buffer1SerialRoute,
  path: "settings",
  component: () => <Buffer1SettingsPage />,
});

export const wagoPower1SerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "wago_power1/$serial",
  component: () => <WagoPower1Page />,
});

export const wagoPower1ControlRoute = createRoute({
  getParentRoute: () => wagoPower1SerialRoute,
  path: "control",
  component: () => <WagoPower1ControlPage />,
});

export const wagoDoTestMachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "wagodotestmachine/$serial",
  component: () => <WagoDoTestMachinePage />,
});

export const wagoDoTestMachineControlRoute = createRoute({
  getParentRoute: () => wagoDoTestMachineSerialRoute,
  path: "control",
  component: () => <WagoDoTestMachineControlPage />,
});

export const wago750_531MachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "wago750531machine/$serial",
  component: () => <Wago750_531MachinePage />,
});

export const wago750_531MachineControlRoute = createRoute({
  getParentRoute: () => wago750_531MachineSerialRoute,
  path: "control",
  component: () => <Wago750_531MachineControlPage />,
});

export const wagoSerialSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "wago_serial/$serial",
  component: () => <WagoSerialPage />,
});

export const wagoSerialControlRoute = createRoute({
  getParentRoute: () => wagoSerialSerialRoute,
  path: "control",
  component: () => <WagoSerialControlPage />,
});

export const wago750_501TestMachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "wago750501testmachine/$serial",
  component: () => <Wago750_501TestMachinePage />,
});

export const wago750_501TestMachineControlRoute = createRoute({
  getParentRoute: () => wago750_501TestMachineSerialRoute,
  path: "control",
  component: () => <Wago750_501TestMachineControlPage />,
});

export const bottlecapsTestMachineSerialRoute = createRoute({
  getParentRoute: () => machinesRoute,
  path: "bottlecapstest/$serial",
  component: () => <BottlecapsTestMachinePage />,
});

export const bottlecapsTestMachineControlRoute = createRoute({
  getParentRoute: () => bottlecapsTestMachineSerialRoute,
  path: "control",
  component: () => <BottlecapsTestMachineControlPage />,
});

export const setupRoute = createRoute({
  getParentRoute: () => sidebarRoute,
  path: "setup",
  component: () => <SetupPage />,
});

export const troubleshootRoute = createRoute({
  getParentRoute: () => setupRoute,
  path: "troubleshoot",
  component: () => <TroubleshootPage />, // Placeholder for future troubleshooting page
});

export const ethercatRoute = createRoute({
  getParentRoute: () => setupRoute,
  path: "ethercat",
  component: () => <EthercatPage />,
});

export const modbusRoute = createRoute({
  getParentRoute: () => setupRoute,
  path: "modbus",
  component: () => <ModbusPage />,
});

export const setupMachinesRoute = createRoute({
  getParentRoute: () => setupRoute,
  path: "machines",
  component: () => <MachinesPage />,
});

export const updateRoute = createRoute({
  getParentRoute: () => setupRoute,
  path: "update",
  component: () => <Outlet />,
});

export const updateChooseVersionRoute = createRoute({
  getParentRoute: () => updateRoute,
  path: "choose-version",
  component: () => <ChooseVersionPage />,
});

export const versionSearchSchema = z
  .object({
    branch: z.string().optional(),
    commit: z.string().optional(),
    tag: z.string().optional(),
  })
  .merge(githubSourceSchema)
  .refine(
    (data) => {
      const definedCount = [data.branch, data.commit, data.tag].filter(
        Boolean,
      ).length;
      return definedCount === 1;
    },
    {
      message: "Exactly one of branch, commit, or tag must be defined",
      path: ["error"],
    },
  );

export type VersionSearch = z.infer<typeof versionSearchSchema>;

export const updateChangelogRoute = createRoute({
  getParentRoute: () => updateRoute,
  path: "changelog",
  component: () => <ChangelogPage />,
  validateSearch: versionSearchSchema,
});

export const updateExecuteRoute = createRoute({
  getParentRoute: () => updateRoute,
  path: "execute",
  component: () => <UpdateExecutePage />,
  validateSearch: versionSearchSchema,
});

export const rootTree = RootRoute.addChildren([
  sidebarRoute.addChildren([
    setupRoute.addChildren([
      ethercatRoute,
      modbusRoute,
      setupMachinesRoute,
      updateRoute.addChildren([
        updateChooseVersionRoute,
        updateChangelogRoute,
        updateExecuteRoute,
      ]),
      troubleshootRoute,
    ]),
    machinesRoute.addChildren([
      laser1SerialRoute.addChildren([
        laser1ControlRoute,
        laser1ManualRoute,
        laser1GraphsRoute,
        laser1PresetsRoute,
        laser1SettingsRoute,
      ]),

      testMachineSerialRoute.addChildren([testMachineControlRoute]),

      testMachineStepperSerialRoute.addChildren([
        testMachineStepperControlRoute,
      ]),

      analogInputTestMachineSerialRoute.addChildren([
        analogInputTestMachineControlRoute,
      ]),

      wago8chDioTestMachineRoute.addChildren([
        wago8chDioTestMachineControlRoute,
      ]),

      wagoAiTestMachineSerialRoute.addChildren([wagoAiTestMachineControlRoute]),

      wagoSerialSerialRoute.addChildren([wagoSerialControlRoute]),

      digitalInputTestMachineSerialRoute.addChildren([
        digitalInputTestMachineControlRoute,
      ]),

      ip20TestMachineSerialRoute.addChildren([ip20TestMachineControlRoute]),

      testMotorSerialRoute.addChildren([testMotorControlRoute]),

      aquapathDualHeatedSerialRoute.addChildren([
        aquapathDualHeatedControlRoute,
        aquapathDualHeatedGraphRoute,
        aquapathDualHeatedSettingsRoute,
        aquapathDualHeatedManualRoute,
      ]),
      aquapathSingleHeatedSerialRoute.addChildren([
        aquapathSingleHeatedControlRoute,
        aquapathSingleHeatedGraphRoute,
        aquapathSingleHeatedSettingsRoute,
        aquapathSingleHeatedManualRoute,
      ]),

      winder2_7031SerialRoute.addChildren([
        winder2_7031ControlRoute,
        winder2_7031ManualRoute,
        winder2_7031SettingsRoute,
        winder2_7031GraphsRoute,
        winder2_7031PresetsRoute,
      ]),

      winder2SerialRoute.addChildren([
        winder2ControlRoute,
        winder2ManualRoute,
        winder2SettingsRoute,
        winder2GraphsRoute,
        winder2PresetsRoute,
      ]),

      rewinderSerialRoute.addChildren([
        rewinderControlRoute,
        rewinderSettingsRoute,
        rewinderGraphsRoute,
        rewinderPresetsRoute,
      ]),

      extruder2Route.addChildren([
        extruder2ControlRoute,
        extruder2SettingsRoute,
        extruder2ManualRoute,
        extruder2GraphsRoute,
        extruder2PresetsRoute,
      ]),

      extruder3Route.addChildren([
        extruder3ControlRoute,
        extruder3SettingsRoute,
        extruder3ManualRoute,
        extruder3GraphsRoute,
        extruder3PresetsRoute,
      ]),

      mock1SerialRoute.addChildren([
        mock1ControlRoute,
        mock1GraphRoute,
        mock1PresetsRoute,
      ]),

      wagoPower1SerialRoute.addChildren([wagoPower1ControlRoute]),

      buffer1SerialRoute.addChildren([buffer1ControlRoute]),

      wagoDoTestMachineSerialRoute.addChildren([wagoDoTestMachineControlRoute]),

      wago750_531MachineSerialRoute.addChildren([
        wago750_531MachineControlRoute,
      ]),

      wago750_501TestMachineSerialRoute.addChildren([
        wago750_501TestMachineControlRoute,
      ]),

      bottlecapsTestMachineSerialRoute.addChildren([
        bottlecapsTestMachineControlRoute,
      ]),

      wago750430DiMachineSerialRoute.addChildren([
        wago750430DiMachineControlRoute,
      ]),

      wago750460MachineSerialRoute.addChildren([wago750460MachineControlRoute]),
      wago750_553MachineSerialRoute.addChildren([
        wago750_553MachineControlRoute,
      ]),
    ]),
  ]),
]);
