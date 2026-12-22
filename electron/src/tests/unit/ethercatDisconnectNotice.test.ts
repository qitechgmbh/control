import { describe, expect, it, vi } from "vitest";
import type { EthercatFramesLostSummary } from "@/client/ethercatDisconnectNotice";

const toastErrorMock = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({ toast: { error: toastErrorMock } }));
vi.mock("@/routes/router", () => ({ router: { navigate: vi.fn() } }));

const TS = 1_700_000_000_000;

async function setupHandler() {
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
  return {
    store,
    handler,
    resolveEthercatDisconnectNotice,
    cleanup: () => updater.destroy(),
  };
}

function framesLostEvent(
  overrides: Partial<EthercatFramesLostSummary>,
  ts = TS,
) {
  return {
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
      ...overrides,
    },
    ts,
  };
}

describe("mainMessageHandler disconnect & disturbance tracking", () => {
  it("sets runtime_stopped, fires 15s toast, survives disconnect and PreOp, and recovers only on confirmed OP", async () => {
    const { store, handler, resolveEthercatDisconnectNotice, cleanup } =
      await setupHandler();
    const errorMessage =
      "EtherCAT connection lost. Restarting backend automatically.";

    handler({
      name: "EthercatDevicesEvent",
      data: { Error: errorMessage },
      ts: TS + 500,
    });
    expect(store.getState().lastEthercatDisconnectError).toEqual({
      cause: "runtime_stopped",
      title: "EtherCAT Connection Lost",
      message: errorMessage,
      ts: TS + 500,
      recoveredToOp: false,
    });
    expect(toastErrorMock).toHaveBeenCalledTimes(1);
    expect(toastErrorMock).toHaveBeenCalledWith("EtherCAT Connection Lost", {
      description: errorMessage,
      duration: 15000,
      id: "ethercat-disturbance",
    });

    // Simulate /main disconnect transient reset
    store.setState({
      ethercatDevices: null,
      ethercatState: null,
      ethercatFramesLost: null,
      machines: null,
      ethercatInterfaceDiscovery: null,
    });
    handler({
      name: "EthercatStateEvent",
      data: { State: "lost" },
      ts: TS + 1500,
    });
    handler({
      name: "EthercatStateEvent",
      data: { State: "preop" },
      ts: TS + 2500,
    });
    handler({
      name: "EthercatDevicesEvent",
      data: { Done: { devices: [] } },
      ts: TS + 2600,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "runtime_stopped",
      message: errorMessage,
      ts: TS + 500,
      recoveredToOp: false,
    });

    // Trailing frame loss must not downgrade runtime_stopped
    handler(
      framesLostEvent(
        {
          total: 5,
          last_consecutive: 5,
          last_failed_at: TS + 3000,
          frame_losses_total: 5,
        },
        TS + 3000,
      ),
    );
    expect(store.getState().lastEthercatDisconnectError?.cause).toBe(
      "runtime_stopped",
    );

    // State("op") alone while subdevices are still out of OP must not recover
    handler({
      name: "EthercatStateEvent",
      data: { State: "op" },
      ts: TS + 10_000,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "runtime_stopped",
      recoveredToOp: false,
    });

    handler(framesLostEvent({ all_subdevices_operational: true }, TS + 10_100));
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "runtime_stopped",
      recoveredToOp: true,
    });
    expect(
      resolveEthercatDisconnectNotice(
        store.getState().lastEthercatDisconnectError,
        { kind: "dismiss" },
      ).next,
    ).toBeNull();
    cleanup();
  });

  it("distinguishes link_drop from frame_loss, deduplicates toasts mid-outage, and marks OP recovery", async () => {
    const { store, handler, cleanup } = await setupHandler();
    handler({ name: "EthercatStateEvent", data: { State: "op" }, ts: TS });
    handler(framesLostEvent({ all_subdevices_operational: true }));
    expect(store.getState().lastEthercatDisconnectError).toBeNull();

    handler(
      framesLostEvent(
        {
          total: 2,
          last_consecutive: 2,
          last_failed_at: TS + 100,
          link_drops_total: 1,
          carrier_down: true,
        },
        TS + 100,
      ),
    );
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      title: "EtherCAT Link Drop (Cable / Connector)",
      recoveredToOp: false,
    });
    expect(toastErrorMock).toHaveBeenCalledTimes(1);

    // Continued outage with carrier down must not emit a duplicate toast
    handler(
      framesLostEvent(
        {
          total: 5,
          last_consecutive: 5,
          last_failed_at: TS + 400,
          link_drops_total: 1,
          carrier_down: true,
        },
        TS + 400,
      ),
    );
    expect(toastErrorMock).toHaveBeenCalledTimes(1);

    // Carrier up before all subdevices return to OP stays unrecovered
    handler(
      framesLostEvent(
        {
          total: 5,
          last_consecutive: 5,
          last_failed_at: TS + 400,
          link_drops_total: 1,
        },
        TS + 1800,
      ),
    );
    expect(store.getState().lastEthercatDisconnectError?.recoveredToOp).toBe(
      false,
    );

    handler(
      framesLostEvent(
        {
          total: 5,
          last_consecutive: 5,
          last_failed_at: TS + 400,
          link_drops_total: 1,
          all_subdevices_operational: true,
        },
        TS + 2200,
      ),
    );
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      recoveredToOp: true,
    });

    handler(
      framesLostEvent(
        {
          total: 7,
          last_consecutive: 2,
          last_failed_at: TS + 5000,
          frame_losses_total: 2,
          link_drops_total: 1,
        },
        TS + 5000,
      ),
    );
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "frame_loss",
      title: "EtherCAT Frame Losses",
      recoveredToOp: false,
    });
    expect(toastErrorMock).toHaveBeenCalledTimes(2);
    cleanup();
  });

  it("retains lastConnectedMachines and suppresses duplicate toast when escalating from link_drop to runtime_stopped", async () => {
    const { store, handler, cleanup } = await setupHandler();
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
      ts: TS + 20_000,
    });
    handler(
      framesLostEvent(
        {
          total: 1,
          last_consecutive: 1,
          last_failed_at: TS + 21_000,
          link_drops_total: 1,
          carrier_down: true,
        },
        TS + 21_000,
      ),
    );
    expect(toastErrorMock).toHaveBeenCalledTimes(1);

    handler({
      name: "EthercatDevicesEvent",
      data: {
        Error: "EtherCAT connection lost. Restarting backend automatically.",
      },
      ts: TS + 51_000,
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

    handler({
      name: "MachinesEvent",
      data: { machines: [] },
      ts: TS + 51_000,
    });
    expect(store.getState().machines?.data.machines).toEqual([]);
    expect(store.getState().lastConnectedMachines).toEqual([winder]);
    cleanup();
  });

  it("resets isIntentionalPreop back to false once EtherCAT returns to OP", async () => {
    const { store, handler, cleanup } = await setupHandler();
    store.setState({ isIntentionalPreop: true });
    handler({ name: "EthercatStateEvent", data: { State: "preop" }, ts: TS });
    expect(store.getState().isIntentionalPreop).toBe(true);
    handler({
      name: "EthercatStateEvent",
      data: { State: "op" },
      ts: TS + 10_000,
    });
    expect(store.getState().isIntentionalPreop).toBe(false);
    cleanup();
  });

  it("does not mark link_drop recoveredToOp after backend restart while terminals stay disconnected", async () => {
    const { store, handler, cleanup } = await setupHandler();
    handler({ name: "EthercatStateEvent", data: { State: "op" }, ts: TS });
    handler(
      framesLostEvent(
        {
          total: 1,
          last_consecutive: 1,
          last_failed_at: TS + 100,
          link_drops_total: 1,
          carrier_down: true,
        },
        TS + 100,
      ),
    );

    store.setState({
      ethercatDevices: null,
      ethercatState: null,
      ethercatFramesLost: null,
      machines: null,
      ethercatInterfaceDiscovery: null,
    });
    handler({
      name: "EthercatInterfaceDiscoveryEvent",
      data: { Discovering: true },
      ts: TS + 2000,
    });
    handler(framesLostEvent({ all_subdevices_operational: false }, TS + 2000));
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      recoveredToOp: false,
    });

    // Even a payload with all_subdevices_operational=true must not recover without State("op")
    handler(framesLostEvent({ all_subdevices_operational: true }, TS + 2500));
    expect(store.getState().lastEthercatDisconnectError?.recoveredToOp).toBe(
      false,
    );

    handler({
      name: "EthercatStateEvent",
      data: { State: "op" },
      ts: TS + 10_000,
    });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      recoveredToOp: true,
    });
    cleanup();
  });

  it("recovers a link_drop notice when OP recovery and a trailing frame loss share a report window", async () => {
    const { store, handler, cleanup } = await setupHandler();
    handler({ name: "EthercatStateEvent", data: { State: "op" }, ts: TS });
    handler(
      framesLostEvent(
        {
          total: 2,
          last_consecutive: 2,
          last_failed_at: TS + 100,
          link_drops_total: 1,
          carrier_down: true,
        },
        TS + 100,
      ),
    );
    handler(
      framesLostEvent(
        {
          total: 3,
          last_consecutive: 1,
          last_failed_at: TS + 200,
          frame_losses_total: 1,
          link_drops_total: 1,
          all_subdevices_operational: true,
        },
        TS + 200,
      ),
    );
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      recoveredToOp: true,
    });
    cleanup();
  });

  it("treats counters of the first snapshot after a UI reconnect as baseline", async () => {
    const { store, handler, cleanup } = await setupHandler();
    const pastCounters = {
      total: 3,
      last_consecutive: 3,
      last_failed_at: TS - 60_000,
      frame_losses_total: 1,
      link_drops_total: 1,
      all_subdevices_operational: true,
    };
    handler(framesLostEvent(pastCounters));
    handler({ name: "EthercatStateEvent", data: { State: "op" }, ts: TS });
    expect(store.getState().lastEthercatDisconnectError).toBeNull();
    expect(toastErrorMock).not.toHaveBeenCalled();

    handler(
      framesLostEvent({
        ...pastCounters,
        total: 4,
        link_drops_total: 2,
        carrier_down: true,
        all_subdevices_operational: false,
      }),
    );
    expect(store.getState().lastEthercatDisconnectError?.cause).toBe(
      "link_drop",
    );
    expect(toastErrorMock).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("reports a link that is down in the first snapshot", async () => {
    const { store, handler, cleanup } = await setupHandler();
    handler(
      framesLostEvent({ total: 3, link_drops_total: 1, carrier_down: true }),
    );
    handler({ name: "EthercatStateEvent", data: { State: "op" }, ts: TS });
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      cause: "link_drop",
      recoveredToOp: false,
    });
    expect(toastErrorMock).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("toasts once for repeated in-OP frame losses and again when terminals leave OP", async () => {
    const { store, handler, cleanup } = await setupHandler();
    handler({ name: "EthercatStateEvent", data: { State: "op" }, ts: TS });
    handler(framesLostEvent({ all_subdevices_operational: true }));
    for (let total = 1; total <= 10; total++) {
      handler(
        framesLostEvent(
          {
            total,
            last_consecutive: 1,
            frame_losses_total: total,
            all_subdevices_operational: true,
          },
          TS + total,
        ),
      );
    }
    expect(toastErrorMock).toHaveBeenCalledTimes(1);
    expect(store.getState().lastEthercatDisconnectError?.ts).toBe(TS + 10);

    handler(framesLostEvent({ total: 11, frame_losses_total: 11 }, TS + 11));
    expect(toastErrorMock).toHaveBeenCalledTimes(2);
    expect(store.getState().lastEthercatDisconnectError?.recoveredToOp).toBe(
      false,
    );
    cleanup();
  });

  it("names a terminal that left OP without lost frames", async () => {
    const { store, handler, cleanup } = await setupHandler();
    handler({ name: "EthercatStateEvent", data: { State: "op" }, ts: TS });
    handler(framesLostEvent({ total: 3, all_subdevices_operational: true }));
    handler(framesLostEvent({ total: 3 }, TS + 1));
    expect(store.getState().lastEthercatDisconnectError).toMatchObject({
      title: "EtherCAT Terminal Out of OP",
      recoveredToOp: false,
    });
    expect(toastErrorMock.mock.calls[0][0]).toBe("EtherCAT Terminal Out of OP");

    handler(
      framesLostEvent({ total: 3, all_subdevices_operational: true }, TS + 2),
    );
    expect(store.getState().lastEthercatDisconnectError?.recoveredToOp).toBe(
      true,
    );
    cleanup();
  });

  it("does not recover on OP while the link is down", async () => {
    const { store, handler, cleanup } = await setupHandler();
    handler(
      framesLostEvent({ carrier_down: true, all_subdevices_operational: true }),
    );
    handler({ name: "EthercatStateEvent", data: { State: "op" }, ts: TS });
    expect(store.getState().lastEthercatDisconnectError?.recoveredToOp).toBe(
      false,
    );
    cleanup();
  });

  it("replaces the frame loss toast with the runtime loss and keeps every machine", async () => {
    const { store, handler, cleanup } = await setupHandler();
    const machines = [1, 2, 3].map((serial) => ({
      machine_identification_unique: {
        machine_identification: { vendor: 1, machine: 2 },
        serial,
      },
      error: null,
    }));
    const emitMachines = (remaining: typeof machines) =>
      handler({
        name: "MachinesEvent",
        data: { machines: remaining },
        ts: TS,
      });
    handler({ name: "EthercatStateEvent", data: { State: "op" }, ts: TS });
    emitMachines(machines);
    handler(framesLostEvent({ all_subdevices_operational: true }));

    handler(framesLostEvent({ all_subdevices_operational: false }));
    handler({
      name: "EthercatDevicesEvent",
      data: {
        Error: "EtherCAT connection lost. Restarting backend automatically.",
      },
      ts: TS,
    });
    handler({ name: "EthercatStateEvent", data: { State: "lost" }, ts: TS });
    emitMachines(machines.slice(1));
    emitMachines(machines.slice(2));
    emitMachines([]);

    expect(toastErrorMock).toHaveBeenLastCalledWith(
      "EtherCAT Connection Lost",
      expect.anything(),
    );
    expect(
      new Set(toastErrorMock.mock.calls.map(([, options]) => options.id)),
    ).toEqual(new Set(["ethercat-disturbance"]));
    expect(store.getState().lastConnectedMachines).toEqual(machines);
    cleanup();
  });

  it("drops a machine that is removed while EtherCAT is healthy", async () => {
    const { store, handler, cleanup } = await setupHandler();
    const machines = [1, 2].map((serial) => ({
      machine_identification_unique: {
        machine_identification: { vendor: 1, machine: 2 },
        serial,
      },
      error: null,
    }));
    handler({ name: "EthercatStateEvent", data: { State: "op" }, ts: TS });
    handler({ name: "MachinesEvent", data: { machines }, ts: TS });
    handler({
      name: "MachinesEvent",
      data: { machines: machines.slice(1) },
      ts: TS,
    });
    expect(store.getState().lastConnectedMachines).toEqual(machines.slice(1));
    cleanup();
  });
});
