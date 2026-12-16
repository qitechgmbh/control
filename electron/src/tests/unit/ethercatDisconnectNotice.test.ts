import { describe, expect, it, vi } from "vitest";

const toastErrorMock = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({
  toast: {
    error: toastErrorMock,
  },
}));

vi.mock("@/routes/router", () => ({
  router: {
    navigate: vi.fn(),
  },
}));

describe("mainMessageHandler disconnect & disturbance tracking", () => {
  it("sets lastEthercatDisconnectError, fires 15s toast, survives disconnect and PreOp, and marks recovered only on confirmed OP", async () => {
    toastErrorMock.mockReset();
    vi.resetModules();

    const { createMainNamespaceStore, mainMessageHandler } =
      await import("@/client/mainNamespace");
    const { resolveEthercatDisconnectNotice } =
      await import("@/client/ethercatDisconnectNotice");
    const { ThrottledStoreUpdater } = await import("@/client/socketioStore");

    const store = createMainNamespaceStore();
    const updater = new ThrottledStoreUpdater(store);
    const handler = mainMessageHandler(store, updater);
    const ts = 1_700_000_000_500;
    const errorMessage =
      "EtherCAT connection lost. Restarting backend automatically.";

    handler({
      name: "EthercatDevicesEvent",
      data: { Error: errorMessage },
      ts,
    });

    expect(store.getState().lastEthercatDisconnectError).toEqual({
      cause: "runtime_stopped",
      title: "EtherCAT Connection Lost",
      message: errorMessage,
      ts,
      recoveredToOp: false,
    });
    expect(toastErrorMock).toHaveBeenCalledTimes(1);
    expect(toastErrorMock).toHaveBeenCalledWith("EtherCAT Connection Lost", {
      description: errorMessage,
      duration: 15000,
    });

    // Simulate Socket.IO disconnect reset from socketioStore.ts
    store.setState({
      ethercatDevices: null,
      ethercatState: null,
      ethercatFramesLost: null,
      machines: null,
      ethercatInterfaceDiscovery: null,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "runtime_stopped",
      message: errorMessage,
      ts,
    });

    // Intermediate non-op states and PreOp devices_done must NOT prematurely clear the notice
    handler({
      name: "EthercatStateEvent",
      data: { State: "lost" },
      ts: ts + 1000,
    });
    handler({
      name: "EthercatStateEvent",
      data: { State: "preop" },
      ts: ts + 2000,
    });
    handler({
      name: "EthercatDevicesEvent",
      data: { Done: { devices: [] } },
      ts: ts + 2100,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "runtime_stopped",
      message: errorMessage,
      ts,
      recoveredToOp: false,
    });

    // Trailing frames_lost event must NOT downgrade an active runtime_stopped notice
    handler({
      name: "EthercatFramesLostEvent",
      data: {
        total: 5,
        last_consecutive: 5,
        last_failed_at: ts + 2500,
        frame_losses_total: 5,
        rescued_retries_total: 0,
        link_drops_total: 0,
        carrier_down: false,
        all_subdevices_operational: false,
      },
      ts: ts + 2500,
    });
    expect(store.getState().lastEthercatDisconnectError?.cause).toBe(
      "runtime_stopped",
    );

    // State("op") while all_subdevices_operational is still false must NOT clear or mark recovered
    handler({
      name: "EthercatStateEvent",
      data: { State: "op" },
      ts: ts + 10_000,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "runtime_stopped",
      recoveredToOp: false,
    });

    // Confirmed operational report transitions runtime_stopped to recoveredToOp: true
    handler({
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
      ts: ts + 10_100,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "runtime_stopped",
      recoveredToOp: true,
    });

    // Dismiss clears the recovered notice cleanly
    const dismissed = resolveEthercatDisconnectNotice(
      store.getState().lastEthercatDisconnectError,
      { kind: "dismiss" },
    );
    expect(dismissed.next).toBeNull();

    updater.destroy();
  });

  it("distinguishes link_drop from frame_loss, deduplicates toasts mid-outage, and marks OP recovery", async () => {
    toastErrorMock.mockReset();
    vi.resetModules();

    const { createMainNamespaceStore, mainMessageHandler } =
      await import("@/client/mainNamespace");
    const { ThrottledStoreUpdater } = await import("@/client/socketioStore");

    const store = createMainNamespaceStore();
    const updater = new ThrottledStoreUpdater(store);
    const handler = mainMessageHandler(store, updater);
    const ts = 1_700_000_010_000;

    // Healthy baseline in OP
    handler({
      name: "EthercatStateEvent",
      data: { State: "op" },
      ts,
    });
    handler({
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
      ts,
    });
    expect(store.getState().lastEthercatDisconnectError).toBeNull();

    // Link drop with terminal leaving OP -> link_drop banner + single toast
    handler({
      name: "EthercatFramesLostEvent",
      data: {
        total: 2,
        last_consecutive: 2,
        last_failed_at: ts + 100,
        frame_losses_total: 0,
        rescued_retries_total: 0,
        link_drops_total: 1,
        carrier_down: true,
        all_subdevices_operational: false,
      },
      ts: ts + 100,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      title: "EtherCAT Link Drop (Cable / Connector)",
      recoveredToOp: false,
    });
    expect(toastErrorMock).toHaveBeenCalledTimes(1);

    // Continued outage with carrier still down must not fire duplicate toasts
    handler({
      name: "EthercatFramesLostEvent",
      data: {
        total: 5,
        last_consecutive: 5,
        last_failed_at: ts + 400,
        frame_losses_total: 0,
        rescued_retries_total: 0,
        link_drops_total: 1,
        carrier_down: true,
        all_subdevices_operational: false,
      },
      ts: ts + 400,
    });
    expect(toastErrorMock).toHaveBeenCalledTimes(1);

    // Link returns while terminal is still recovering outside OP -> stays not recovered
    handler({
      name: "EthercatFramesLostEvent",
      data: {
        total: 5,
        last_consecutive: 5,
        last_failed_at: ts + 400,
        frame_losses_total: 0,
        rescued_retries_total: 0,
        link_drops_total: 1,
        carrier_down: false,
        all_subdevices_operational: false,
      },
      ts: ts + 1800,
    });
    expect(store.getState().lastEthercatDisconnectError?.recoveredToOp).toBe(
      false,
    );

    // All subdevices return to OP -> banner transitions to recoveredToOp: true
    handler({
      name: "EthercatFramesLostEvent",
      data: {
        total: 5,
        last_consecutive: 5,
        last_failed_at: ts + 400,
        frame_losses_total: 0,
        rescued_retries_total: 0,
        link_drops_total: 1,
        carrier_down: false,
        all_subdevices_operational: true,
      },
      ts: ts + 2200,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      recoveredToOp: true,
    });

    // Subsequent frame loss with carrier up transitions to frame_loss + new toast
    handler({
      name: "EthercatFramesLostEvent",
      data: {
        total: 7,
        last_consecutive: 2,
        last_failed_at: ts + 5000,
        frame_losses_total: 2,
        rescued_retries_total: 0,
        link_drops_total: 1,
        carrier_down: false,
        all_subdevices_operational: false,
      },
      ts: ts + 5000,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "frame_loss",
      title: "EtherCAT Frame Losses",
      recoveredToOp: false,
    });
    expect(toastErrorMock).toHaveBeenCalledTimes(2);

    updater.destroy();
  });

  it("retains lastConnectedMachines and suppresses duplicate toast when escalating from <30s link_drop to >30s runtime_stopped", async () => {
    toastErrorMock.mockReset();
    vi.resetModules();

    const { createMainNamespaceStore, mainMessageHandler } =
      await import("@/client/mainNamespace");
    const { ThrottledStoreUpdater } = await import("@/client/socketioStore");

    const store = createMainNamespaceStore();
    const updater = new ThrottledStoreUpdater(store);
    const handler = mainMessageHandler(store, updater);

    const winder = {
      machine_identification_unique: {
        machine_identification: { vendor: 1, machine: 2 },
        serial: 1001,
      },
      error: null,
    };

    handler({
      name: "MachinesEvent",
      data: { machines: [winder] },
      ts: 1_700_000_020_000,
    });
    expect(store.getState().lastConnectedMachines).toEqual([winder]);

    // Link drop followed by fatal runtime stop escalates smoothly without a 2nd toast
    handler({
      name: "EthercatFramesLostEvent",
      data: {
        total: 1,
        last_consecutive: 1,
        last_failed_at: 1_700_000_021_000,
        frame_losses_total: 0,
        rescued_retries_total: 0,
        link_drops_total: 1,
        carrier_down: true,
        all_subdevices_operational: false,
      },
      ts: 1_700_000_021_000,
    });
    expect(toastErrorMock).toHaveBeenCalledTimes(1);

    handler({
      name: "EthercatDevicesEvent",
      data: {
        Error: "EtherCAT connection lost. Restarting backend automatically.",
      },
      ts: 1_700_000_051_000,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "runtime_stopped",
      title: "EtherCAT Link Lost",
      recoveredToOp: false,
    });
    expect(store.getState().lastEthercatDisconnectError?.message).toContain(
      "> 30 s",
    );
    expect(toastErrorMock).toHaveBeenCalledTimes(1);

    // Bus lost -> backend broadcasts empty machines array
    handler({
      name: "MachinesEvent",
      data: { machines: [] },
      ts: 1_700_000_051_000,
    });
    expect(store.getState().machines?.data.machines).toEqual([]);
    expect(store.getState().lastConnectedMachines).toEqual([winder]);

    updater.destroy();
  });

  it("resets isIntentionalPreop back to false once EtherCAT returns to OP", async () => {
    toastErrorMock.mockReset();
    vi.resetModules();

    const { createMainNamespaceStore, mainMessageHandler } =
      await import("@/client/mainNamespace");
    const { ThrottledStoreUpdater } = await import("@/client/socketioStore");

    const store = createMainNamespaceStore();
    const updater = new ThrottledStoreUpdater(store);
    const handler = mainMessageHandler(store, updater);

    store.setState({ isIntentionalPreop: true });
    handler({
      name: "EthercatStateEvent",
      data: { State: "preop" },
      ts: 1_700_000_080_000,
    });
    expect(store.getState().isIntentionalPreop).toBe(true);

    handler({
      name: "EthercatStateEvent",
      data: { State: "op" },
      ts: 1_700_000_090_000,
    });
    expect(store.getState().isIntentionalPreop).toBe(false);

    updater.destroy();
  });

  it("does not mark link_drop recoveredToOp after backend restart while terminals stay disconnected", async () => {
    toastErrorMock.mockReset();
    vi.resetModules();

    const { createMainNamespaceStore, mainMessageHandler } =
      await import("@/client/mainNamespace");
    const { ThrottledStoreUpdater } = await import("@/client/socketioStore");

    const store = createMainNamespaceStore();
    const updater = new ThrottledStoreUpdater(store);
    const handler = mainMessageHandler(store, updater);
    const ts = 1_700_000_100_000;

    // Running in OP, then cable is unplugged
    handler({ name: "EthercatStateEvent", data: { State: "op" }, ts });
    handler({
      name: "EthercatFramesLostEvent",
      data: {
        total: 1,
        last_consecutive: 1,
        last_failed_at: ts + 100,
        frame_losses_total: 0,
        rescued_retries_total: 0,
        link_drops_total: 1,
        carrier_down: true,
        all_subdevices_operational: false,
      },
      ts: ts + 100,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      recoveredToOp: false,
    });

    // User clicks "Restart Backend Process" while terminals remain unplugged:
    // /main disconnects and clears transient state while preserving disconnect notice
    store.setState({
      ethercatDevices: null,
      ethercatState: null,
      ethercatFramesLost: null,
      machines: null,
      ethercatInterfaceDiscovery: null,
    });

    // Fresh backend boots with no cable connected -> stuck discovering
    handler({
      name: "EthercatInterfaceDiscoveryEvent",
      data: { Discovering: true },
      ts: ts + 2000,
    });
    handler({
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
      ts: ts + 2000,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      recoveredToOp: false,
    });

    // Even if a stale/default payload claims all_subdevices_operational: true before OP,
    // missing State("op") prevents false Connection Restored recovery
    handler({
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
      ts: ts + 2500,
    });
    expect(store.getState().lastEthercatDisconnectError?.recoveredToOp).toBe(
      false,
    );

    // Only once cable is reconnected and backend actually enters OP does it recover
    handler({
      name: "EthercatStateEvent",
      data: { State: "op" },
      ts: ts + 10000,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      recoveredToOp: true,
    });

    updater.destroy();
  });

  it("recovers a link_drop notice when operational recovery arrives in the same report window as a trailing frame loss", async () => {
    toastErrorMock.mockReset();
    vi.resetModules();

    const { createMainNamespaceStore, mainMessageHandler } =
      await import("@/client/mainNamespace");
    const { ThrottledStoreUpdater } = await import("@/client/socketioStore");

    const store = createMainNamespaceStore();
    const updater = new ThrottledStoreUpdater(store);
    const handler = mainMessageHandler(store, updater);
    const ts = 1_700_000_000_000;

    handler({
      name: "EthercatStateEvent",
      data: { State: "op" },
      ts,
    });
    handler({
      name: "EthercatFramesLostEvent",
      data: {
        total: 2,
        last_consecutive: 2,
        last_failed_at: ts + 100,
        frame_losses_total: 0,
        rescued_retries_total: 0,
        link_drops_total: 1,
        carrier_down: true,
        all_subdevices_operational: false,
      },
      ts: ts + 100,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      recoveredToOp: false,
    });

    // Trailing failed cycle increments total in the same 100ms report window where carrier & OP recover
    handler({
      name: "EthercatFramesLostEvent",
      data: {
        total: 3,
        last_consecutive: 1,
        last_failed_at: ts + 200,
        frame_losses_total: 1,
        rescued_retries_total: 0,
        link_drops_total: 1,
        carrier_down: false,
        all_subdevices_operational: true,
      },
      ts: ts + 200,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      recoveredToOp: true,
    });

    updater.destroy();
  });
});
