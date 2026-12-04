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

describe("mainMessageHandler disconnect error tracking", () => {
  it("sets lastEthercatDisconnectError, fires 15s toast, survives disconnect and non-op states, and clears on op", async () => {
    toastErrorMock.mockReset();
    vi.resetModules();

    const { createMainNamespaceStore, mainMessageHandler } =
      await import("@/client/mainNamespace");
    const { ThrottledStoreUpdater } = await import("@/client/socketioStore");

    const store = createMainNamespaceStore();
    const updater = new ThrottledStoreUpdater(store);
    const handler = mainMessageHandler(store, updater);
    const ts = 1_700_000_000_500;
    const errorMessage =
      "EtherCAT runtime stopped after fatal bus error — restarting backend automatically...";

    handler({
      name: "EthercatDevicesEvent",
      data: { Error: errorMessage },
      ts,
    });

    expect(store.getState().lastEthercatDisconnectError).toEqual({
      message: errorMessage,
      ts,
    });
    expect(toastErrorMock).toHaveBeenCalledTimes(1);
    expect(toastErrorMock).toHaveBeenCalledWith("EtherCAT Runtime Stopped", {
      description: errorMessage,
      duration: 15000,
    });

    // Simulate Socket.IO disconnect reset from socketioStore.ts
    store.setState({
      ethercatDevices: null,
      ethercatState: null,
      machines: null,
      ethercatInterfaceDiscovery: null,
    });
    expect(store.getState().lastEthercatDisconnectError).toEqual({
      message: errorMessage,
      ts,
    });

    // Intermediate non-op states must NOT prematurely clear the error notice
    handler({ name: "EthercatStateEvent", data: { State: "lost" }, ts: ts + 1000 });
    handler({ name: "EthercatStateEvent", data: { State: "preop" }, ts: ts + 2000 });
    expect(store.getState().lastEthercatDisconnectError).toEqual({
      message: errorMessage,
      ts,
    });

    // Clears once backend returns to OP
    handler({
      name: "EthercatStateEvent",
      data: { State: "op" },
      ts: ts + 10_000,
    });
    expect(store.getState().lastEthercatDisconnectError).toBeNull();

    updater.destroy();
  });
});
