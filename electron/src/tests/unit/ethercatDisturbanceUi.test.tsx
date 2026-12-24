import React from "react";
import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const navigateMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const route = vi.hoisted(() => ({
  pathname: "/_sidebar/machines/extruder3/7/control",
}));
const restartBackendMock = vi.hoisted(() =>
  vi.fn(async () => ({ success: true })),
);

vi.mock("@/routes/router", () => ({ router: { navigate: navigateMock } }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    useRouter: () => ({ navigate: navigateMock }),
    useRouterState: ({
      select,
    }: {
      select: (state: { location: { pathname: string } }) => unknown;
    }) => select({ location: { pathname: route.pathname } }),
    Outlet: () => <button>Extrude</button>,
  };
});
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/components/layout/SidebarLayout", () => ({
  useSidebarlessWidth: () => 800,
}));
vi.mock("@/components/layout/BackButton", () => ({ BackButton: () => null }));
vi.mock("@/components/layout/FullscreenButton", () => ({
  FullscreenButton: () => null,
}));
vi.mock("@/helpers/troubleshoot_helpers", () => ({
  restartBackend: restartBackendMock,
}));

import {
  EthercatDisconnectOverlay,
  EthercatDisturbanceBanner,
  shouldLockMachinePageForEthercatDisconnect,
  useEthercatDisturbanceState,
} from "@/components/feedback/EthercatDisturbanceBanner";
import type { EthercatFramesLostSummary } from "@/client/ethercatDisconnectNotice";
import { mainNamespaceStore } from "@/client/mainNamespace";
import { useSocketioStore } from "@/client/socketioStore";
import { Topbar } from "@/components/layout/Topbar";

const TS = 1_700_000_000_000;

function makeFramesLost(
  overrides: Partial<EthercatFramesLostSummary> = {},
  ts = TS,
) {
  return {
    name: "EthercatFramesLostEvent" as const,
    data: {
      total: 0,
      last_consecutive: 0,
      last_failed_at: null,
      frame_losses_total: 0,
      rescued_retries_total: 0,
      link_drops_total: 0,
      carrier_down: false,
      all_subdevices_operational: true,
      ...overrides,
    },
    ts,
  };
}

function resetStores() {
  useSocketioStore.setState({ backendConnected: true });
  mainNamespaceStore.setState({
    ethercatDevices: null,
    ethercatState: {
      name: "EthercatStateEvent",
      data: { State: "Op" },
      ts: TS,
    },
    ethercatFramesLost: makeFramesLost(),
    machines: null,
    lastConnectedMachines: [],
    ethercatInterfaceDiscovery: null,
    modbusDevices: null,
    isIntentionalPreop: false,
    lastEthercatDisconnectError: null,
  });
}

describe("shouldLockMachinePageForEthercatDisconnect", () => {
  it.each([
    ["/_sidebar/machines/winder2/12345/control", false, true, true],
    ["/_sidebar/machines/winder2/12345/settings", false, true, true],
    ["/_sidebar/machines/extruder3/99/presets", false, true, true],
    ["/_sidebar/machines/winder2/12345/manual", false, true, false],
    ["/_sidebar/machines/winder2/12345/graphs", false, true, false],
    ["/_sidebar/machines/aquapath1/12/graph", false, true, false],
    ["/_sidebar/setup/troubleshoot", false, true, false],
    ["/_sidebar/setup/ethercat", false, true, false],
    ["/_sidebar/machines/winder2/12345/control", false, false, false],
    ["/_sidebar/machines/winder2/12345/control", true, true, false],
    ["/_sidebar/machines/laser1/7/control", false, true, false],
  ])(
    "%s (preop=%s, outOfOp=%s) -> %s",
    (pathname, preop, outOfOp, expected) => {
      expect(
        shouldLockMachinePageForEthercatDisconnect(
          pathname,
          preop,
          outOfOp,
          false,
        ),
      ).toBe(expected);
    },
  );

  it("locks a serial machine when the runtime itself is lost", () => {
    expect(
      shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/machines/laser1/7/control",
        false,
        true,
        true,
      ),
    ).toBe(true);
  });
});

describe("EthercatDisturbanceBanner and EthercatDisconnectOverlay", () => {
  beforeEach(() => {
    resetStores();
    navigateMock.mockReset();
    restartBackendMock.mockClear();
  });

  it("renders nothing when healthy in OP and does not flash before first frames-lost report", () => {
    const { container, rerender } = render(<EthercatDisturbanceBanner />);
    expect(container.firstChild).toBeNull();

    mainNamespaceStore.setState({ ethercatFramesLost: null });
    function LockProbe() {
      const { isIntentionalPreop, hasOutOfOp, runtimeLost, phase } =
        useEthercatDisturbanceState();
      return (
        <div data-testid="lock-probe">
          {`${phase}:${String(shouldLockMachinePageForEthercatDisconnect("/_sidebar/machines/winder2/12345/control", isIntentionalPreop, hasOutOfOp, runtimeLost))}`}
        </div>
      );
    }
    rerender(
      <>
        <EthercatDisturbanceBanner />
        <LockProbe />
      </>,
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("lock-probe")).toHaveTextContent("healthy:false");
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it("renders alert banner and lock overlay on carrier drop", () => {
    mainNamespaceStore.setState({
      ethercatFramesLost: makeFramesLost(
        {
          total: 1,
          last_consecutive: 1,
          last_failed_at: TS + 5000,
          link_drops_total: 1,
          carrier_down: true,
          all_subdevices_operational: false,
        },
        TS + 5000,
      ),
    });

    render(
      <>
        <EthercatDisturbanceBanner />
        <EthercatDisconnectOverlay pathname={route.pathname} />
      </>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByText("EtherCAT Link Drop (Cable / Connector)"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("ethercat-disconnect-overlay"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("EtherCAT Connection Interrupted"),
    ).toBeInTheDocument();
    expect(screen.getByText("Troubleshoot")).toBeInTheDocument();
  });

  it("shows EtherCAT Connection Lost fallback copy when backend drops with no prior disconnect notice", () => {
    useSocketioStore.setState({ backendConnected: false });
    mainNamespaceStore.setState({
      ethercatState: null,
      ethercatFramesLost: null,
      lastEthercatDisconnectError: null,
      lastConnectedMachines: [
        {
          machine_identification_unique: {
            machine_identification: { vendor: 1, machine: 2 },
            serial: 42,
          },
          error: null,
        },
      ],
    });

    render(<EthercatDisturbanceBanner />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("EtherCAT Connection Lost")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Backend connection lost. Waiting for automatic reconnection.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("EtherCAT Terminal Out of OP"),
    ).not.toBeInTheDocument();
  });

  it("renders green Connection Restored banner after short recovery", () => {
    mainNamespaceStore.setState({
      lastEthercatDisconnectError: {
        cause: "link_drop",
        title: "EtherCAT Link Drop (Cable / Connector)",
        message: "Physical Ethernet link dropped.",
        ts: TS + 5000,
        recoveredToOp: true,
      },
    });

    render(<EthercatDisturbanceBanner />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("Connection Restored")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Terminals ready again (OP) — machine can be started manually.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("EtherCAT Link Drop (Cable / Connector)"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Dismiss")).toBeInTheDocument();
  });

  it("renders restarting copy, hideAction deduplication, and >30s Standby recovery copy", () => {
    useSocketioStore.setState({ backendConnected: false });
    mainNamespaceStore.setState({
      ethercatState: {
        name: "EthercatStateEvent",
        data: { State: "lost" },
        ts: TS + 35_000,
      },
      ethercatFramesLost: null,
      lastEthercatDisconnectError: {
        cause: "runtime_stopped",
        title: "EtherCAT Link Lost",
        message:
          "Link dropped (> 30 s or power-cycle). Restarting EtherCAT session; machines reset to Standby.",
        ts: TS + 35_000,
        recoveredToOp: false,
      },
    });

    const { rerender } = render(
      <>
        <EthercatDisturbanceBanner hideAction={true} />
        <EthercatDisconnectOverlay pathname={route.pathname} />
      </>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Check cable and machine power — reconnecting automatically while controls stay locked.",
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Reconnect")).toHaveLength(1);

    act(() => {
      useSocketioStore.setState({ backendConnected: true });
      mainNamespaceStore.setState({
        ethercatState: {
          name: "EthercatStateEvent",
          data: { State: "Op" },
          ts: TS + 50_000,
        },
        ethercatFramesLost: makeFramesLost({}, TS + 50_000),
        lastEthercatDisconnectError: {
          cause: "runtime_stopped",
          title: "EtherCAT Link Lost",
          message: "Link dropped (> 30 s or power-cycle).",
          ts: TS + 35_000,
          recoveredToOp: true,
        },
      });
    });

    rerender(<EthercatDisturbanceBanner />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Terminals ready again (OP) — machines restarted in Standby and can be started manually.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Dismiss")).toBeInTheDocument();
  });

  it("stays quiet during cold boot discovery but keeps red alert after restart while unplugged", () => {
    mainNamespaceStore.setState({
      ethercatState: null,
      ethercatFramesLost: makeFramesLost({ all_subdevices_operational: false }),
      ethercatInterfaceDiscovery: {
        name: "EthercatInterfaceDiscoveryEvent",
        data: { Discovering: true },
        ts: TS,
      },
      lastEthercatDisconnectError: null,
    });
    const { container, rerender } = render(<EthercatDisturbanceBanner />);
    expect(container.firstChild).toBeNull();

    mainNamespaceStore.setState({
      lastEthercatDisconnectError: {
        cause: "link_drop",
        title: "EtherCAT Link Drop (Cable / Connector)",
        message: "Physical Ethernet link dropped.",
        ts: TS + 5000,
        recoveredToOp: false,
      },
    });
    rerender(<EthercatDisturbanceBanner />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Searching for EtherCAT terminals. Check cable and machine power.",
      ),
    ).toBeInTheDocument();
  });

  it("handles in-OP frame_loss warning and avoids 'Link restored' subline on out-of-OP frame_loss", () => {
    mainNamespaceStore.setState({
      lastEthercatDisconnectError: {
        cause: "frame_loss",
        title: "EtherCAT Frame Losses",
        message:
          "EtherCAT frame losses detected while link stayed up (bus remained in OP).",
        ts: TS + 5000,
        recoveredToOp: true,
      },
    });
    const { rerender } = render(<EthercatDisturbanceBanner />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("EtherCAT Frame Losses")).toBeInTheDocument();
    expect(screen.queryByText("Connection Restored")).not.toBeInTheDocument();

    mainNamespaceStore.setState({
      ethercatFramesLost: makeFramesLost(
        {
          total: 4,
          last_consecutive: 4,
          last_failed_at: TS + 5000,
          frame_losses_total: 4,
          all_subdevices_operational: false,
        },
        TS + 5000,
      ),
      lastEthercatDisconnectError: {
        cause: "frame_loss",
        title: "EtherCAT Frame Losses",
        message:
          "EtherCAT frame losses detected while link stayed up. Active machines switched to Standby / Heat.",
        ts: TS + 5000,
        recoveredToOp: false,
      },
    });
    rerender(<EthercatDisturbanceBanner />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Recovering EtherCAT terminals to OP; machine controls stay locked.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Link restored\./)).not.toBeInTheDocument();
  });
});

describe("Standby on a locked machine page", () => {
  const fetchMock = vi.fn();

  function connectMachine(slug: string, machine: number) {
    route.pathname = `/_sidebar/machines/${slug}/7/control`;
    const machines = [
      {
        machine_identification_unique: {
          machine_identification: { vendor: 1, machine },
          serial: 7,
        },
        error: null,
      },
    ];
    mainNamespaceStore.setState({
      machines: { name: "MachinesEvent", data: { machines }, ts: TS },
      lastConnectedMachines: machines,
    });
  }

  beforeEach(() => {
    resetStores();
    toastMock.success.mockReset();
    toastMock.error.mockReset();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () =>
      Response.json({ success: true, error: null }),
    );
    vi.stubGlobal("fetch", fetchMock);
    mainNamespaceStore.setState({
      ethercatFramesLost: makeFramesLost({ all_subdevices_operational: false }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["winder2", 0x0002, { SetMode: "Standby" }],
    ["winder2_7031", 0x0062, { SetMode: "Standby" }],
    ["extruder2", 0x0004, { SetExtruderMode: "Standby" }],
    ["extruder3", 0x0016, { SetExtruderMode: "Standby" }],
    ["aquapath1", 0x0009, { SetAquaPathMode: "Standby" }],
    ["aquapath2", 0x000b, { SetAquaPathMode: "Standby" }],
  ])("sends the %s standby mutation", async (slug, machine, data) => {
    connectMachine(slug, machine);
    render(<Topbar pathname="" items={[]} />);

    expect(screen.getByText("Extrude").closest("[inert]")).not.toBeNull();
    const standby = screen.getByRole("button", { name: "Standby" });
    expect(standby.closest("[inert]")).toBeNull();
    fireEvent.click(standby);

    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith("Standby mode set"),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      machine_identification_unique: {
        machine_identification: { vendor: 1, machine },
        serial: 7,
      },
      data,
    });
  });

  it("disables Standby while the backend is disconnected", () => {
    connectMachine("extruder3", 0x0016);
    useSocketioStore.setState({ backendConnected: false });
    render(<Topbar pathname="" items={[]} />);
    expect(screen.getByRole("button", { name: "Standby" })).toBeDisabled();
  });

  it("reports a failed request instead of success", async () => {
    connectMachine("extruder3", 0x0016);
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<Topbar pathname="" items={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Standby" }));
    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith("Standby failed"),
    );
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Standby" })).toBeEnabled();
  });

  it("reports a request the backend refused", async () => {
    connectMachine("extruder3", 0x0016);
    fetchMock.mockImplementation(async () =>
      Response.json({ success: false, error: "machine not found" }),
    );
    render(<Topbar pathname="" items={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Standby" }));
    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith("Standby failed"),
    );
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("targets the machine of the open page only", async () => {
    connectMachine("winder2", 0x0002);
    const entry = (machine: number, serial: number, error: string | null) => ({
      machine_identification_unique: {
        machine_identification: { vendor: 1, machine },
        serial,
      },
      error,
    });
    mainNamespaceStore.setState({
      machines: {
        name: "MachinesEvent",
        data: {
          machines: [
            entry(0x0002, 8, null),
            entry(0x0016, 7, null),
            entry(0x0002, 7, "failed to build"),
            entry(0x0002, 7, null),
          ],
        },
        ts: TS,
      },
    });
    const { unmount } = render(<Topbar pathname="" items={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Standby" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      JSON.parse(fetchMock.mock.calls[0][1].body).machine_identification_unique,
    ).toEqual(entry(0x0002, 7, null).machine_identification_unique);
    unmount();

    mainNamespaceStore.setState({
      machines: {
        name: "MachinesEvent",
        data: { machines: [entry(0x0002, 7, "failed to build")] },
        ts: TS,
      },
    });
    render(<Topbar pathname="" items={[]} />);
    expect(screen.getByRole("button", { name: "Standby" })).toBeDisabled();
  });

  it("keeps a serial laser page unlocked during an EtherCAT fault", () => {
    connectMachine("laser1", 0x0006);
    render(<Topbar pathname="" items={[]} />);
    expect(screen.getByText("Extrude").closest("[inert]")).toBeNull();
    expect(
      screen.queryByTestId("ethercat-disconnect-overlay"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(/controls stay locked/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Link restored/)).not.toBeInTheDocument();
  });
});
