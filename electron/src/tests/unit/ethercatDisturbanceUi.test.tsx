import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";

const navigateMock = vi.hoisted(() => vi.fn());
const restartBackendMock = vi.hoisted(() =>
  vi.fn(async () => ({ success: true })),
);

vi.mock("@/routes/router", () => ({ router: { navigate: navigateMock } }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, useRouter: () => ({ navigate: navigateMock }) };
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
import type { EthercatFramesLostSummary } from "@/client/ethercatDisconnectNotice";
import { mainNamespaceStore } from "@/client/mainNamespace";
import { useSocketioStore } from "@/client/socketioStore";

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
  ])(
    "%s (preop=%s, outOfOp=%s) -> %s",
    (pathname, preop, outOfOp, expected) => {
      expect(
        shouldLockMachinePageForEthercatDisconnect(pathname, preop, outOfOp),
      ).toBe(expected);
    },
  );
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
      const { isIntentionalPreop, hasOutOfOp, phase } =
        useEthercatDisturbanceState();
      return (
        <div data-testid="lock-probe">
          {`${phase}:${String(shouldLockMachinePageForEthercatDisconnect("/_sidebar/machines/winder2/12345/control", isIntentionalPreop, hasOutOfOp))}`}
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
        <EthercatDisconnectOverlay />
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
        <EthercatDisconnectOverlay />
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
