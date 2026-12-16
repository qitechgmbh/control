import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand";

type Listener = (...args: unknown[]) => void;

class FakeSocket {
  url: string;
  connected = false;
  connectCalls = 0;
  disconnectCalls = 0;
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
    if (!fn) {
      this.listeners.delete(event);
      return this;
    }
    this.listeners.get(event)?.delete(fn);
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
    this.disconnectCalls += 1;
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

vi.mock("socket.io-client", () => ({
  io: (url: string) => {
    const sock = new FakeSocket(url);
    createdSockets.push(sock);
    return sock;
  },
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
  },
}));

const mockRouterState = {
  location: {
    pathname: "/_sidebar/machines/winder2/42/control",
  },
};
const navigateMock = vi.fn();

vi.mock("@/routes/router", () => ({
  router: {
    navigate: navigateMock,
    state: mockRouterState,
  },
}));

const WINDER_IDENT = {
  machine_identification: { vendor: 1, machine: 2 },
  serial: 42,
};

const WINDER_NAMESPACE_ID = {
  type: "machine" as const,
  machine_identification_unique: WINDER_IDENT,
};

describe("socketioStore multi-restart cleanup and reconnection", () => {
  afterEach(() => {
    vi.useRealTimers();
    createdSockets.length = 0;
    navigateMock.mockReset();
    mockRouterState.location.pathname = "/_sidebar/machines/winder2/42/control";
  });

  it("clears repolling and listeners when a machine is removed so repeated backend restarts never crash or spawn zombie sockets", async () => {
    vi.useFakeTimers();
    vi.resetModules();

    const { mainNamespaceStore, mainMessageHandler } =
      await import("@/client/mainNamespace");
    const { useSocketioStore } = await import("@/client/socketioStore");

    useSocketioStore.getState().initNamespace(
      { type: "main" },
      () => mainNamespaceStore,
      (store, updater) => mainMessageHandler(store, updater),
    );

    const mainSocket = createdSockets.find((s) => s.url.endsWith("/main"))!;
    expect(mainSocket).toBeDefined();
    expect(useSocketioStore.getState().backendConnected).toBe(true);

    const emitMachines = (present: boolean, ts: number) => {
      mainSocket.emitLocal("event", {
        name: "MachinesEvent",
        data: {
          machines: present
            ? [{ machine_identification_unique: WINDER_IDENT, error: null }]
            : [],
        },
        ts,
      });
    };

    // Initial boot: machine appears and UI opens the Winder namespace
    emitMachines(true, 1_700_000_001_000);
    useSocketioStore.getState().initNamespace(
      WINDER_NAMESPACE_ID,
      () => createStore(() => ({ value: 0 })),
      () => () => {},
    );
    vi.advanceTimersByTime(600);

    const machineSocket1 = createdSockets.find((s) =>
      s.url.endsWith("/machine/1/2/42"),
    )!;
    expect(machineSocket1).toBeDefined();
    expect(machineSocket1.connected).toBe(true);
    expect(machineSocket1.connectCalls).toBe(1);

    // Restart #1: backend removes machine, then drops transport
    emitMachines(false, 1_700_000_002_000);
    expect(useSocketioStore.getState().hasNamespace(WINDER_NAMESPACE_ID)).toBe(
      false,
    );
    expect(machineSocket1.connected).toBe(false);

    expect(() =>
      mainSocket.simulateServerDrop("transport close"),
    ).not.toThrow();
    expect(useSocketioStore.getState().backendConnected).toBe(false);

    // Backend #2 comes up and re-adds machine: removed socket1 must NEVER reconnect
    mainSocket.connect();
    emitMachines(true, 1_700_000_012_000);
    vi.advanceTimersByTime(2000);
    expect(machineSocket1.connectCalls).toBe(1);
    expect(machineSocket1.connected).toBe(false);

    // UI re-opens Winder namespace with a fresh socket2
    useSocketioStore.getState().initNamespace(
      WINDER_NAMESPACE_ID,
      () => createStore(() => ({ value: 0 })),
      () => () => {},
    );
    vi.advanceTimersByTime(600);

    const machineSockets = createdSockets.filter((s) =>
      s.url.endsWith("/machine/1/2/42"),
    );
    expect(machineSockets).toHaveLength(2);
    const machineSocket2 = machineSockets[1];
    expect(machineSocket2.connected).toBe(true);

    // Restart #2: removing machine + dropping transport must not throw or break /main
    emitMachines(false, 1_700_000_020_000);
    expect(() => {
      machineSocket1.simulateServerDrop("transport close");
      machineSocket2.simulateServerDrop("transport close");
      mainSocket.simulateServerDrop("transport close");
    }).not.toThrow();
    expect(useSocketioStore.getState().backendConnected).toBe(false);

    // /main reconnects cleanly on Restart #2 and even recovers from io server disconnect
    mainSocket.connect();
    expect(useSocketioStore.getState().backendConnected).toBe(true);
    const connectsBeforeServerKick = mainSocket.connectCalls;
    mainSocket.simulateServerDrop("io server disconnect");
    expect(mainSocket.connectCalls).toBe(connectsBeforeServerKick + 1);
    expect(useSocketioStore.getState().backendConnected).toBe(true);
  });

  it("preserves lastConnectedMachines, lastEthercatDisconnectError, and isIntentionalPreop across /main disconnect and reconnect", async () => {
    vi.resetModules();

    const { mainNamespaceStore, mainMessageHandler } =
      await import("@/client/mainNamespace");
    const { useSocketioStore } = await import("@/client/socketioStore");

    useSocketioStore.getState().initNamespace(
      { type: "main" },
      () => mainNamespaceStore,
      (store, updater) => mainMessageHandler(store, updater),
    );

    const mainSocket = createdSockets.find((s) => s.url.endsWith("/main"))!;
    expect(mainSocket).toBeDefined();

    const winder = { machine_identification_unique: WINDER_IDENT, error: null };
    mainSocket.emitLocal("event", {
      name: "MachinesEvent",
      data: { machines: [winder] },
      ts: 1_700_000_100_000,
    });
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

    mainSocket.simulateServerDrop("transport close");
    expect(mainNamespaceStore.getState().lastConnectedMachines).toEqual([
      winder,
    ]);
    expect(
      mainNamespaceStore.getState().lastEthercatDisconnectError,
    ).toMatchObject({
      cause: "link_drop",
      recoveredToOp: false,
    });
    expect(mainNamespaceStore.getState().isIntentionalPreop).toBe(true);

    mainSocket.connect();
    expect(mainNamespaceStore.getState().lastConnectedMachines).toEqual([
      winder,
    ]);
    expect(
      mainNamespaceStore.getState().lastEthercatDisconnectError,
    ).toMatchObject({
      cause: "link_drop",
      recoveredToOp: false,
    });
    expect(mainNamespaceStore.getState().isIntentionalPreop).toBe(true);

    mainSocket.emitLocal("event", {
      name: "EthercatStateEvent",
      data: { State: "op" },
      ts: 1_700_000_120_000,
    });
    expect(mainNamespaceStore.getState().isIntentionalPreop).toBe(false);
  });

  it("keeps operators on Update (#1855), Troubleshoot, and blurred machine pages on /main disconnect while redirecting on intentional PreOp or setup pages", async () => {
    vi.resetModules();
    const { mainMessageHandler, mainNamespaceStore } =
      await import("@/client/mainNamespace");
    const { shouldRedirectToEthercatOnMainDisconnect, useSocketioStore } =
      await import("@/client/socketioStore");
    const { useUpdateStore } = await import("@/stores/updateStore");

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

    useSocketioStore.getState().initNamespace(
      { type: "main" },
      () => mainNamespaceStore,
      (store, updater) => mainMessageHandler(store, updater),
    );
    const mainSocket = createdSockets.find((s) => s.url.endsWith("/main"))!;
    expect(mainSocket).toBeDefined();

    // 1. Staying on Setup -> Update -> Execute suppresses redirect on disconnect (#1855).
    mockRouterState.location.pathname = "/_sidebar/setup/update/execute";
    useUpdateStore.setState({ isUpdating: false });
    mainNamespaceStore.setState({ isIntentionalPreop: false });
    mainSocket.connect();
    mainSocket.simulateServerDrop("transport close");
    expect(navigateMock).not.toHaveBeenCalled();

    // 2. Active update suppresses redirect even if user navigated elsewhere (#1855).
    mockRouterState.location.pathname = "/_sidebar/setup/machines";
    useUpdateStore.setState({ isUpdating: true });
    mainSocket.connect();
    mainSocket.simulateServerDrop("transport close");
    expect(navigateMock).not.toHaveBeenCalled();

    // 3. Unintended disconnect on a machine page keeps the user on the blurred machine page
    //    and preserves the frozen machine store until reconnect.
    vi.useFakeTimers();
    mockRouterState.location.pathname = "/_sidebar/machines/winder2/42/control";
    useUpdateStore.setState({ isUpdating: false });
    mainNamespaceStore.setState({ isIntentionalPreop: false });
    mainSocket.connect();
    mainSocket.emitLocal("event", {
      name: "MachinesEvent",
      data: {
        machines: [
          { machine_identification_unique: WINDER_IDENT, error: null },
        ],
      },
      ts: 1_700_000_200_000,
    });
    useSocketioStore.getState().initNamespace(
      WINDER_NAMESPACE_ID,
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
    expect(
      (
        useSocketioStore
          .getState()
          .getNamespace(WINDER_NAMESPACE_ID)
          ?.store.getState() as { rpm: number }
      ).rpm,
    ).toBe(49);

    mainSocket.simulateServerDrop("transport close");
    expect(navigateMock).not.toHaveBeenCalled();
    expect(
      (
        useSocketioStore
          .getState()
          .getNamespace(WINDER_NAMESPACE_ID)
          ?.store.getState() as { rpm: number }
      ).rpm,
    ).toBe(49);

    // 4. Intentional PreOp restart on a machine page still redirects to Setup -> EtherCat.
    mainNamespaceStore.setState({ isIntentionalPreop: true });
    mainSocket.connect();
    mainSocket.simulateServerDrop("transport close");
    expect(navigateMock).toHaveBeenCalledWith({
      to: "/_sidebar/setup/ethercat",
    });
  });
});
