import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";

const navigateMock = vi.hoisted(() => vi.fn());
const restartBackendMock = vi.hoisted(() =>
  vi.fn(async () => ({ success: true })),
);

vi.mock("@/routes/router", () => ({
  router: {
    navigate: navigateMock,
  },
}));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    useRouter: () => ({ navigate: navigateMock }),
  };
});

vi.mock("@/helpers/troubleshoot_helpers", () => ({
  restartBackend: restartBackendMock,
}));

import {
  EthercatDisconnectOverlay,
  EthercatDisturbanceBanner,
  shouldLockMachinePageForEthercatDisconnect,
  useEthercatDisturbanceState,
} from "@/components/feedback/EthercatDisturbanceBanner";
import { mainNamespaceStore } from "@/client/mainNamespace";
import { useSocketioStore } from "@/client/socketioStore";

function resetStores() {
  useSocketioStore.setState({ backendConnected: true });
  mainNamespaceStore.setState({
    ethercatDevices: null,
    ethercatState: {
      name: "EthercatStateEvent",
      data: { State: "Op" },
      ts: 1_700_000_000_000,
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
      ts: 1_700_000_000_000,
    },
    machines: null,
    lastConnectedMachines: [],
    ethercatInterfaceDiscovery: null,
    modbusDevices: null,
    isIntentionalPreop: false,
    lastEthercatDisconnectError: null,
  });
}

describe("shouldLockMachinePageForEthercatDisconnect", () => {
  it("locks interactive machine pages when out of OP", () => {
    expect(
      shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/machines/winder2/12345/control",
        false,
        true,
      ),
    ).toBe(true);
    expect(
      shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/machines/winder2/12345/settings",
        false,
        true,
      ),
    ).toBe(true);
    expect(
      shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/machines/extruder3/99/presets",
        false,
        true,
      ),
    ).toBe(true);
  });

  it("keeps read-only machine tabs and setup pages unlocked", () => {
    expect(
      shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/machines/winder2/12345/manual",
        false,
        true,
      ),
    ).toBe(false);
    expect(
      shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/machines/winder2/12345/graphs",
        false,
        true,
      ),
    ).toBe(false);
    expect(
      shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/machines/aquapath1/12/graph",
        false,
        true,
      ),
    ).toBe(false);
    expect(
      shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/setup/troubleshoot",
        false,
        true,
      ),
    ).toBe(false);
    expect(
      shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/setup/ethercat",
        false,
        true,
      ),
    ).toBe(false);
  });

  it("never locks when healthy or in intentional PreOp", () => {
    expect(
      shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/machines/winder2/12345/control",
        false,
        false,
      ),
    ).toBe(false);
    expect(
      shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/machines/winder2/12345/control",
        true,
        true,
      ),
    ).toBe(false);
  });
});

describe("EthercatDisturbanceBanner and EthercatDisconnectOverlay", () => {
  beforeEach(() => {
    resetStores();
    navigateMock.mockReset();
    restartBackendMock.mockClear();
  });

  it("renders nothing when EtherCAT is healthy in OP", () => {
    const { container } = render(<EthercatDisturbanceBanner />);
    expect(container.firstChild).toBeNull();
  });

  it("does not flash red banner or lock controls on healthy OP startup before first frames-lost report", () => {
    mainNamespaceStore.setState({
      ethercatState: {
        name: "EthercatStateEvent",
        data: { State: "Op" },
        ts: 1_700_000_000_000,
      },
      ethercatFramesLost: null,
      lastEthercatDisconnectError: null,
    });

    function LockProbe() {
      const { isIntentionalPreop, hasOutOfOp, phase } =
        useEthercatDisturbanceState();
      const locked = shouldLockMachinePageForEthercatDisconnect(
        "/_sidebar/machines/winder2/12345/control",
        isIntentionalPreop,
        hasOutOfOp,
      );
      return <div data-testid="lock-probe">{`${phase}:${String(locked)}`}</div>;
    }

    const { container } = render(
      <>
        <EthercatDisturbanceBanner />
        <LockProbe />
      </>,
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("lock-probe")).toHaveTextContent("healthy:false");
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it("renders native alert banner and dialog-style lock overlay on carrier drop", () => {
    mainNamespaceStore.setState({
      ethercatFramesLost: {
        name: "EthercatFramesLostEvent",
        data: {
          total: 1,
          last_consecutive: 1,
          last_failed_at: 1_700_000_005_000,
          frame_losses_total: 0,
          rescued_retries_total: 0,
          link_drops_total: 1,
          carrier_down: true,
          all_subdevices_operational: false,
        },
        ts: 1_700_000_005_000,
      },
    });

    render(
      <>
        <EthercatDisturbanceBanner />
        <EthercatDisconnectOverlay />
      </>,
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Disconnected")).not.toBeInTheDocument();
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

  it("renders green Connection Restored status banner with Dismiss after recovery", () => {
    mainNamespaceStore.setState({
      lastEthercatDisconnectError: {
        cause: "link_drop",
        title: "EtherCAT Link Drop (Cable / Connector)",
        message: "Physical Ethernet link dropped.",
        ts: 1_700_000_005_000,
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

  it("renders calm restarting phase copy, unified overlay heading, hideAction support, and >30s Connection Restored Standby copy", () => {
    useSocketioStore.setState({ backendConnected: false });
    mainNamespaceStore.setState({
      ethercatState: {
        name: "EthercatStateEvent",
        data: { State: "lost" },
        ts: 1_700_000_035_000,
      },
      ethercatFramesLost: null,
      lastEthercatDisconnectError: {
        cause: "runtime_stopped",
        title: "EtherCAT Link Lost",
        message:
          "Link dropped (> 30 s or power-cycle). Restarting EtherCAT session; machines reset to Standby.",
        ts: 1_700_000_035_000,
        recoveredToOp: false,
      },
    });

    const { rerender } = render(
      <>
        <EthercatDisturbanceBanner hideAction={true} />
        <EthercatDisconnectOverlay />
      </>,
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Check cable and machine power — reconnecting automatically while controls stay locked.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("EtherCAT Connection Interrupted"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Reconnect")).toHaveLength(1);

    act(() => {
      useSocketioStore.setState({ backendConnected: true });
      mainNamespaceStore.setState({
        ethercatState: {
          name: "EthercatStateEvent",
          data: { State: "Op" },
          ts: 1_700_000_050_000,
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
          ts: 1_700_000_050_000,
        },
        lastEthercatDisconnectError: {
          cause: "runtime_stopped",
          title: "EtherCAT Link Lost",
          message:
            "Link dropped (> 30 s or power-cycle). Restarting EtherCAT session; machines reset to Standby.",
          ts: 1_700_000_035_000,
          recoveredToOp: true,
        },
      });
    });

    rerender(<EthercatDisturbanceBanner />);

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("Connection Restored")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Terminals ready again (OP) — machines restarted in Standby and can be started manually.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Dismiss")).toBeInTheDocument();
  });

  it("stays quiet during cold boot discovery when no prior disconnect happened", () => {
    mainNamespaceStore.setState({
      ethercatState: null,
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
          all_subdevices_operational: false,
        },
        ts: 1_700_000_000_000,
      },
      ethercatInterfaceDiscovery: {
        name: "EthercatInterfaceDiscoveryEvent",
        data: { Discovering: true },
        ts: 1_700_000_000_000,
      },
      lastEthercatDisconnectError: null,
    });

    const { container } = render(<EthercatDisturbanceBanner />);
    expect(container.firstChild).toBeNull();
  });

  it("keeps red alert banner when backend restarts while terminals remain unplugged", () => {
    mainNamespaceStore.setState({
      ethercatState: null,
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
          all_subdevices_operational: false,
        },
        ts: 1_700_000_010_000,
      },
      ethercatInterfaceDiscovery: {
        name: "EthercatInterfaceDiscoveryEvent",
        data: { Discovering: true },
        ts: 1_700_000_010_000,
      },
      lastEthercatDisconnectError: {
        cause: "link_drop",
        title: "EtherCAT Link Drop (Cable / Connector)",
        message:
          "Physical Ethernet link dropped. Check connectors and cabling.",
        ts: 1_700_000_005_000,
        recoveredToOp: false,
      },
    });

    render(<EthercatDisturbanceBanner />);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByText("EtherCAT Link Drop (Cable / Connector)"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Connection Restored")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Searching for EtherCAT terminals. Check cable and machine power.",
      ),
    ).toBeInTheDocument();
  });

  it("renders a dismissable warning banner for isolated frame_loss while bus stayed in OP", () => {
    mainNamespaceStore.setState({
      lastEthercatDisconnectError: {
        cause: "frame_loss",
        title: "EtherCAT Frame Losses",
        message:
          "EtherCAT frame losses detected while link stayed up (bus remained in OP).",
        ts: 1_700_000_005_000,
        recoveredToOp: true,
      },
    });

    render(<EthercatDisturbanceBanner />);

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("EtherCAT Frame Losses")).toBeInTheDocument();
    expect(screen.queryByText("Connection Restored")).not.toBeInTheDocument();
    expect(screen.getByText("Dismiss")).toBeInTheDocument();
  });

  it("does not show 'Link restored' subline during an out-of-OP frame_loss fault", () => {
    mainNamespaceStore.setState({
      ethercatFramesLost: {
        name: "EthercatFramesLostEvent",
        data: {
          total: 4,
          last_consecutive: 4,
          last_failed_at: 1_700_000_005_000,
          frame_losses_total: 4,
          rescued_retries_total: 0,
          link_drops_total: 0,
          carrier_down: false,
          all_subdevices_operational: false,
        },
        ts: 1_700_000_005_000,
      },
      lastEthercatDisconnectError: {
        cause: "frame_loss",
        title: "EtherCAT Frame Losses",
        message:
          "EtherCAT frame losses detected while link stayed up. Active machines switched to Standby / Heat.",
        ts: 1_700_000_005_000,
        recoveredToOp: false,
      },
    });

    render(<EthercatDisturbanceBanner />);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Recovering EtherCAT terminals to OP; machine controls stay locked.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Link restored\./)).not.toBeInTheDocument();
  });
});
