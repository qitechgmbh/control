import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const navigateMock = vi.hoisted(() => vi.fn());
const route = vi.hoisted(() => ({ pathname: "" }));

vi.mock("@/routes/router", () => ({ router: { navigate: navigateMock } }));
vi.mock("@/lib/useOnSubpath", () => ({ useOnSubpath: () => false }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
  Outlet: () => null,
  useRouter: () => ({ navigate: navigateMock }),
  useRouterState: () => ({ location: { pathname: route.pathname } }),
}));

import { mainNamespaceStore } from "@/client/mainNamespace";
import { useSocketioStore } from "@/client/socketioStore";
import { SidebarLayout } from "@/components/layout/SidebarLayout";

const TS = 1_700_000_000_000;
const machineEntry = (machine: number, serial: number) => ({
  machine_identification_unique: {
    machine_identification: { vendor: 1, machine },
    serial,
  },
  error: null,
});
const WINDER = machineEntry(0x0002, 7);
const EXTRUDER = machineEntry(0x0016, 8);
const LASER = machineEntry(0x0006, 9);

type MachineEntry = ReturnType<typeof machineEntry>;

const machinesEvent = (machines: MachineEntry[]) => ({
  name: "MachinesEvent" as const,
  data: { machines },
  ts: TS,
});
const link = (serial: number) =>
  screen
    .getAllByRole("link")
    .find((a) => a.getAttribute("href")?.includes(`/${serial}/control`));

describe("SidebarLayout during an EtherCAT disturbance", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    navigateMock.mockReset();
    route.pathname = "/_sidebar/machines/winder2/7/control";
    useSocketioStore.setState({ backendConnected: true });
    mainNamespaceStore.setState({
      ethercatDevices: null,
      ethercatState: {
        name: "EthercatStateEvent",
        data: { State: "Op" },
        ts: TS,
      },
      ethercatFramesLost: {
        name: "EthercatFramesLostEvent",
        data: {
          total: 0,
          last_consecutive: 0,
          last_failed_at: null,
          frame_losses_total: 0,
          rescued_retries_total: 0,
          link_drops_total: 0,
          carrier_down: false,
          all_subdevices_operational: true,
        },
        ts: TS,
      },
      machines: machinesEvent([WINDER, LASER]),
      lastConnectedMachines: [WINDER, EXTRUDER, LASER],
      ethercatInterfaceDiscovery: null,
      modbusDevices: null,
      isIntentionalPreop: false,
      lastEthercatDisconnectError: null,
    });
  });

  it("labels EtherCAT machines but not a reachable laser", () => {
    const framesLost = mainNamespaceStore.getState().ethercatFramesLost!;
    mainNamespaceStore.setState({
      ethercatFramesLost: {
        ...framesLost,
        data: { ...framesLost.data, all_subdevices_operational: false },
      },
    });
    render(<SidebarLayout />);
    expect(link(7)).toHaveTextContent("Out of OP");
    expect(link(9)).not.toHaveTextContent("Out of OP");
  });

  it("keeps every lost machine listed and stays on the open machine page", () => {
    mainNamespaceStore.setState({
      ethercatState: {
        name: "EthercatStateEvent",
        data: { State: "lost" },
        ts: TS,
      },
      machines: machinesEvent([]),
    });
    render(<SidebarLayout />);
    for (const serial of [7, 8, 9]) {
      expect(link(serial)).toHaveTextContent("Link Lost");
    }
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("leaves the page of a machine that is removed while healthy", () => {
    mainNamespaceStore.setState({ machines: machinesEvent([LASER]) });
    render(<SidebarLayout />);
    expect(link(7)).toBeUndefined();
    expect(navigateMock).toHaveBeenCalledWith({
      to: "/_sidebar/setup/machines",
    });
  });
});
