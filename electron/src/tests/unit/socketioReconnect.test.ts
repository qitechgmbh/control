import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand";

type Listener = (...args: unknown[]) => void;

class FakeSocket {
  url: string;
  connected = false;
  connectCalls = 0;
  private listeners = new Map<string, Set<Listener>>();

  constructor(url: string) {
    this.url = url;
  }

  on(event: string, fn: Listener) {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(fn);
    this.listeners.set(event, set);
    return this;
  }

  off(event: string, fn?: Listener) {
    if (!fn) this.listeners.delete(event);
    else this.listeners.get(event)?.delete(fn);
    return this;
  }

  emitLocal(event: string, ...args: unknown[]) {
    for (const fn of Array.from(this.listeners.get(event) ?? [])) {
      fn(...args);
    }
  }

  connect() {
    this.connectCalls += 1;
    this.connected = true;
    this.emitLocal("connect");
    return this;
  }

  disconnect() {
    if (this.connected) {
      this.connected = false;
      this.emitLocal("disconnect", "io client disconnect");
    }
    return this;
  }

  simulateServerDrop(reason = "transport close") {
    if (!this.connected) return;
    this.connected = false;
    this.emitLocal("disconnect", reason);
  }
}

const createdSockets: FakeSocket[] = [];
const mockRouterState = {
  location: { pathname: "/_sidebar/machines/winder2/42/control" },
};
const navigateMock = vi.fn();

vi.mock("socket.io-client", () => ({
  io: (url: string) => {
    const sock = new FakeSocket(url);
    createdSockets.push(sock);
    return sock;
  },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/routes/router", () => ({
  router: { navigate: navigateMock, state: mockRouterState },
}));

const WINDER_IDENT = {
  machine_identification: { vendor: 1, machine: 2 },
  serial: 42,
};
const WINDER_NS = {
  type: "machine" as const,
  machine_identification_unique: WINDER_IDENT,
};
const WINDER_ENTRY = {
  machine_identification_unique: WINDER_IDENT,
  error: null,
};

async function setupMain() {
  vi.resetModules();
  const main = await import("@/client/mainNamespace");
  const socketio = await import("@/client/socketioStore");
  const update = await import("@/stores/updateStore");
  socketio.useSocketioStore.getState().initNamespace(
    { type: "main" },
    () => main.mainNamespaceStore,
    (store, updater) => main.mainMessageHandler(store, updater),
  );
  const mainSocket = createdSockets.find((s) => s.url.endsWith("/main"))!;
  const emitMachines = (present: boolean, ts: number) =>
    mainSocket.emitLocal("event", {
      name: "MachinesEvent",
      data: { machines: present ? [WINDER_ENTRY] : [] },
      ts,
    });
  return { ...main, ...socketio, ...update, mainSocket, emitMachines };
}

describe("socketioStore multi-restart cleanup and reconnection", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    createdSockets.length = 0;
    navigateMock.mockReset();
    mockRouterState.location.pathname = "/_sidebar/machines/winder2/42/control";
  });

  it("clears repolling and listeners when a machine is removed across repeated restarts", async () => {
    vi.useFakeTimers();
    const { useSocketioStore, mainSocket, emitMachines } = await setupMain();
    expect(useSocketioStore.getState().backendConnected).toBe(true);

    emitMachines(true, 1_700_000_001_000);
    useSocketioStore.getState().initNamespace(
      WINDER_NS,
      () => createStore(() => ({ value: 0 })),
      () => () => {},
    );
    vi.advanceTimersByTime(600);
    const machineSocket1 = createdSockets.find((s) =>
      s.url.endsWith("/machine/1/2/42"),
    )!;
    expect(machineSocket1.connected).toBe(true);

    emitMachines(false, 1_700_000_002_000);
    expect(useSocketioStore.getState().hasNamespace(WINDER_NS)).toBe(false);
    expect(machineSocket1.connected).toBe(false);
    expect(() => mainSocket.simulateServerDrop()).not.toThrow();

    // Removed socket1 must never reconnect when the machine returns
    mainSocket.connect();
    emitMachines(true, 1_700_000_012_000);
    vi.advanceTimersByTime(2000);
    expect(machineSocket1.connectCalls).toBe(1);
    expect(machineSocket1.connected).toBe(false);

    useSocketioStore.getState().initNamespace(
      WINDER_NS,
      () => createStore(() => ({ value: 0 })),
      () => () => {},
    );
    vi.advanceTimersByTime(600);
    const machineSockets = createdSockets.filter((s) =>
      s.url.endsWith("/machine/1/2/42"),
    );
    expect(machineSockets).toHaveLength(2);
    expect(machineSockets[1].connected).toBe(true);

    emitMachines(false, 1_700_000_020_000);
    expect(() => {
      machineSocket1.simulateServerDrop();
      machineSockets[1].simulateServerDrop();
      mainSocket.simulateServerDrop();
    }).not.toThrow();
    expect(useSocketioStore.getState().backendConnected).toBe(false);

    mainSocket.connect();
    const beforeKick = mainSocket.connectCalls;
    mainSocket.simulateServerDrop("io server disconnect");
    expect(mainSocket.connectCalls).toBe(beforeKick + 1);
    expect(useSocketioStore.getState().backendConnected).toBe(true);
  });

  it("preserves lastConnectedMachines, lastEthercatDisconnectError, and isIntentionalPreop across /main reconnect", async () => {
    const { mainNamespaceStore, mainSocket, emitMachines } = await setupMain();
    emitMachines(true, 1_700_000_100_000);
    mainSocket.emitLocal("event", {
      name: "EthercatFramesLostEvent",
      data: {
        total: 1,
        last_consecutive: 1,
        last_failed_at: 1_700_000_101_000,
        frame_losses_total: 0,
        rescued_retries_total: 0,
        link_drops_total: 1,
        carrier_down: true,
        all_subdevices_operational: false,
      },
      ts: 1_700_000_101_000,
    });
    mainNamespaceStore.setState({ isIntentionalPreop: true });

    for (const step of ["disconnect", "reconnect"] as const) {
      if (step === "disconnect") mainSocket.simulateServerDrop();
      else mainSocket.connect();
      expect(mainNamespaceStore.getState().lastConnectedMachines).toEqual([
        WINDER_ENTRY,
      ]);
      expect(
        mainNamespaceStore.getState().lastEthercatDisconnectError,
      ).toMatchObject({ cause: "link_drop", recoveredToOp: false });
      expect(mainNamespaceStore.getState().isIntentionalPreop).toBe(true);
    }
  });

  it("keeps machine pages locked after the backend was killed until OP is confirmed", async () => {
    const { mainNamespaceStore, mainSocket, emitMachines } = await setupMain();
    const emitState = (State: string) =>
      mainSocket.emitLocal("event", {
        name: "EthercatStateEvent",
        data: { State },
        ts: 1_700_000_100_000,
      });
    const notice = () =>
      mainNamespaceStore.getState().lastEthercatDisconnectError;
    emitMachines(true, 1_700_000_100_000);
    emitState("op");

    mainSocket.simulateServerDrop();
    mainSocket.connect();
    emitState("init");
    expect(notice()).toMatchObject({
      cause: "runtime_stopped",
      recoveredToOp: false,
    });

    emitState("op");
    expect(notice()?.recoveredToOp).toBe(false);
    mainSocket.emitLocal("event", {
      name: "EthercatFramesLostEvent",
      data: {
        total: 0,
        last_consecutive: 0,
        last_failed_at: null,
        all_subdevices_operational: true,
      },
      ts: 1_700_000_102_000,
    });
    expect(notice()?.recoveredToOp).toBe(true);
  });

  it.each([
    { reason: "EtherCAT never reached OP", state: "init", preop: false },
    { reason: "PreOp is intentional", state: "op", preop: true },
  ])(
    "raises no notice on a backend restart when $reason",
    async ({ state, preop }) => {
      const { mainNamespaceStore, mainSocket, emitMachines } =
        await setupMain();
      emitMachines(true, 1_700_000_100_000);
      mainSocket.emitLocal("event", {
        name: "EthercatStateEvent",
        data: { State: state },
        ts: 1_700_000_100_000,
      });
      mainNamespaceStore.setState({ isIntentionalPreop: preop });
      mainSocket.simulateServerDrop();
      expect(
        mainNamespaceStore.getState().lastEthercatDisconnectError,
      ).toBeNull();
    },
  );

  it.each([
    { enabled: false, label: "clears", expectedCause: undefined },
    { enabled: true, label: "keeps", expectedCause: "runtime_stopped" },
  ])(
    "$label the disturbance notice after a restart with EtherCAT enabled=$enabled",
    async ({ enabled, expectedCause }) => {
      const getEthercatEnabled = vi.fn(async () => ({
        success: true,
        enabled,
      }));
      const { mainNamespaceStore, mainSocket } = await setupMain();
      vi.stubGlobal("troubleshoot", { getEthercatEnabled });
      mainSocket.emitLocal("event", {
        name: "EthercatDevicesEvent",
        data: { Error: "EtherCAT connection lost." },
        ts: 1_700_000_101_000,
      });
      mainSocket.simulateServerDrop();
      expect(
        mainNamespaceStore.getState().lastEthercatDisconnectError?.cause,
      ).toBe("runtime_stopped");

      mainSocket.connect();
      await vi.waitFor(() => expect(getEthercatEnabled).toHaveBeenCalled());
      await Promise.resolve();
      await Promise.resolve();
      expect(
        mainNamespaceStore.getState().lastEthercatDisconnectError?.cause,
      ).toBe(expectedCause);
    },
  );

  it("guards redirects on Update (#1855), Troubleshoot, and blurred machine pages while redirecting on intentional PreOp", async () => {
    const {
      mainNamespaceStore,
      shouldRedirectToEthercatOnMainDisconnect,
      useSocketioStore,
      useUpdateStore,
      mainSocket,
      emitMachines,
    } = await setupMain();

    expect(
      shouldRedirectToEthercatOnMainDisconnect(
        "/_sidebar/machines/winder2/42/control",
        false,
        false,
      ),
    ).toBe(false);
    expect(
      shouldRedirectToEthercatOnMainDisconnect(
        "/_sidebar/machines/winder2/42/control",
        false,
        true,
      ),
    ).toBe(true);
    expect(
      shouldRedirectToEthercatOnMainDisconnect(
        "/_sidebar/setup/machines",
        false,
        false,
      ),
    ).toBe(true);
    expect(
      shouldRedirectToEthercatOnMainDisconnect(
        "/_sidebar/setup/troubleshoot",
        false,
        false,
      ),
    ).toBe(false);
    expect(
      shouldRedirectToEthercatOnMainDisconnect("/_sidebar/setup/manual", false),
    ).toBe(false);
    expect(
      shouldRedirectToEthercatOnMainDisconnect(
        "/_sidebar/setup/update/execute",
        false,
      ),
    ).toBe(false);
    expect(
      shouldRedirectToEthercatOnMainDisconnect(
        "/_sidebar/setup/update/choose-version",
        false,
      ),
    ).toBe(false);
    expect(
      shouldRedirectToEthercatOnMainDisconnect(
        "/_sidebar/setup/machines",
        true,
      ),
    ).toBe(false);

    mockRouterState.location.pathname = "/_sidebar/setup/update/execute";
    useUpdateStore.setState({ isUpdating: false });
    mainNamespaceStore.setState({ isIntentionalPreop: false });
    mainSocket.simulateServerDrop();
    expect(navigateMock).not.toHaveBeenCalled();

    mockRouterState.location.pathname = "/_sidebar/setup/machines";
    useUpdateStore.setState({ isUpdating: true });
    mainSocket.connect();
    mainSocket.simulateServerDrop();
    expect(navigateMock).not.toHaveBeenCalled();

    vi.useFakeTimers();
    mockRouterState.location.pathname = "/_sidebar/machines/winder2/42/control";
    useUpdateStore.setState({ isUpdating: false });
    mainNamespaceStore.setState({ isIntentionalPreop: false });
    mainSocket.connect();
    emitMachines(true, 1_700_000_200_000);
    useSocketioStore.getState().initNamespace(
      WINDER_NS,
      () => createStore(() => ({ rpm: 0 })),
      (store) => (event) => {
        store.setState({ rpm: (event.data as { rpm: number }).rpm });
      },
    );
    vi.advanceTimersByTime(600);
    const machineSocket = createdSockets.find((s) =>
      s.url.endsWith("/machine/1/2/42"),
    )!;
    machineSocket.emitLocal("event", {
      name: "LiveValuesEvent",
      data: { rpm: 49 },
      ts: 1_700_000_201_000,
    });
    const rpm = () =>
      (
        useSocketioStore
          .getState()
          .getNamespace(WINDER_NS)
          ?.store.getState() as { rpm: number }
      ).rpm;
    expect(rpm()).toBe(49);

    mainSocket.simulateServerDrop();
    expect(navigateMock).not.toHaveBeenCalled();
    expect(rpm()).toBe(49);

    mainNamespaceStore.setState({ isIntentionalPreop: true });
    mainSocket.connect();
    mainSocket.simulateServerDrop();
    expect(navigateMock).toHaveBeenCalledWith({
      to: "/_sidebar/setup/ethercat",
    });
  });
});
