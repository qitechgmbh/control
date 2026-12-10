import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";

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
} from "@/components/EthercatDisturbanceBanner";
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

  it("renders prominent Disconnected alert banner and lock overlay on carrier drop", () => {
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
    expect(screen.getByText("Disconnected")).toBeInTheDocument();
    expect(
      screen.getByText("EtherCAT Link Drop (Cable / Connector)"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("ethercat-disconnect-overlay"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Machine Disconnected — Controls Locked"),
    ).toBeInTheDocument();
    expect(screen.getByText("Troubleshoot & Logs")).toBeInTheDocument();
  });

  it("renders green Ready (OP) status banner with Dismiss after recovery", () => {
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
    expect(screen.getByText("Ready (OP)")).toBeInTheDocument();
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

  it("keeps red Disconnected banner when backend restarts while terminals remain unplugged", () => {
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
        message: "Physical Ethernet link dropped on the EtherCAT port.",
        ts: 1_700_000_005_000,
        recoveredToOp: false,
      },
    });

    render(<EthercatDisturbanceBanner />);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Disconnected")).toBeInTheDocument();
    expect(screen.queryByText("Ready (OP)")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Searching for EtherCAT terminals — check RJ45 cable and machine power.",
      ),
    ).toBeInTheDocument();
  });
});
