import React, { useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { Icon } from "@/components/Icon";
import { TouchButton } from "@/components/touch/TouchButton";
import { mainNamespaceStore, useMainNamespace } from "@/client/mainNamespace";
import { useSocketioStore } from "@/client/socketioStore";
import { restartBackend } from "@/helpers/troubleshoot_helpers";

const READ_ONLY_MACHINE_TABS = new Set(["manual", "graphs", "graph"]);

export interface EthercatDisturbanceState {
  isIntentionalPreop: boolean;
  carrierDown: boolean;
  allSubdevicesOperational: boolean;
  runtimeLost: boolean;
  isDiscovering: boolean;
  isDisconnectedCause: boolean;
  hasOutOfOp: boolean;
  isRecoveredToOp: boolean;
  shouldShowBanner: boolean;
  title: string;
  message: string;
  lastDisconnectTs: number | null;
}

export function shouldLockMachinePageForEthercatDisconnect(
  pathname: string,
  isIntentionalPreop: boolean,
  hasOutOfOp: boolean,
): boolean {
  if (isIntentionalPreop || !hasOutOfOp) {
    return false;
  }
  const match = pathname.match(/\/machines\/[^/]+\/\d+(?:\/([^/]+))?/);
  if (!match) {
    return false;
  }
  const tab = match[1]?.toLowerCase();
  if (tab && READ_ONLY_MACHINE_TABS.has(tab)) {
    return false;
  }
  return true;
}

export function useEthercatDisturbanceState(): EthercatDisturbanceState {
  const {
    ethercatFramesLost,
    ethercatState,
    ethercatInterfaceDiscovery,
    lastEthercatDisconnectError,
    lastConnectedMachines,
    isIntentionalPreop,
  } = useMainNamespace();
  const backendConnected = useSocketioStore((s) => s.backendConnected);

  const stateLower = ethercatState?.data.State.toLowerCase();
  const busIsOp = stateLower === "op";
  const isDiscovering = ethercatInterfaceDiscovery?.data.Discovering === true;
  const allSubdevicesOperational =
    busIsOp && (ethercatFramesLost?.data.all_subdevices_operational ?? false);
  const carrierDown = ethercatFramesLost?.data.carrier_down ?? false;
  const runtimeLost =
    stateLower === "lost" ||
    (!backendConnected &&
      (lastConnectedMachines.length > 0 ||
        lastEthercatDisconnectError !== null));
  const hasOutOfOp =
    carrierDown ||
    runtimeLost ||
    (busIsOp && !allSubdevicesOperational) ||
    (lastEthercatDisconnectError !== null && !allSubdevicesOperational);
  const isRecoveredToOp =
    busIsOp &&
    allSubdevicesOperational &&
    !carrierDown &&
    !runtimeLost &&
    Boolean(lastEthercatDisconnectError?.recoveredToOp);
  const isDisconnectedCause =
    carrierDown ||
    runtimeLost ||
    isDiscovering ||
    lastEthercatDisconnectError?.cause === "link_drop" ||
    lastEthercatDisconnectError?.cause === "runtime_stopped";
  const shouldShowBanner =
    !isIntentionalPreop && (Boolean(lastEthercatDisconnectError) || hasOutOfOp);

  const title =
    lastEthercatDisconnectError?.title ??
    (carrierDown
      ? "EtherCAT Link Drop (Cable / Connector)"
      : "EtherCAT Terminal Out of OP");

  const message =
    lastEthercatDisconnectError?.message ??
    (carrierDown
      ? "Physical Ethernet link dropped on the EtherCAT port. Check RJ45 connectors and cabling."
      : "One or more EtherCAT terminals left OP. Active machines switched to safe Standby / Heat mode.");

  return {
    isIntentionalPreop,
    carrierDown,
    allSubdevicesOperational,
    runtimeLost,
    isDiscovering,
    isDisconnectedCause,
    hasOutOfOp,
    isRecoveredToOp,
    shouldShowBanner,
    title,
    message,
    lastDisconnectTs: lastEthercatDisconnectError?.ts ?? null,
  };
}

function useEthercatReconnectAction() {
  const [isReconnecting, setIsReconnecting] = useState(false);
  const reconnectInFlight = useRef(false);

  const handleReconnect = async () => {
    if (reconnectInFlight.current) {
      return;
    }
    reconnectInFlight.current = true;
    setIsReconnecting(true);
    try {
      const result = await restartBackend();
      if (result.success) {
        toast.success("EtherCAT reconnect initiated");
      } else {
        toast.error(`Reconnect failed: ${result.error ?? "unknown error"}`);
      }
    } catch (error) {
      toast.error(`Reconnect failed: ${String(error)}`);
    } finally {
      reconnectInFlight.current = false;
      setIsReconnecting(false);
    }
  };

  return { isReconnecting, handleReconnect };
}

export function EthercatDisturbanceBanner() {
  const state = useEthercatDisturbanceState();
  const { isReconnecting, handleReconnect } = useEthercatReconnectAction();

  if (!state.shouldShowBanner) {
    return null;
  }

  const {
    isRecoveredToOp,
    isDiscovering,
    isDisconnectedCause,
    title,
    message,
    lastDisconnectTs,
  } = state;

  const handleDismiss = () => {
    mainNamespaceStore.setState({ lastEthercatDisconnectError: null });
  };

  const statusBadge = isRecoveredToOp
    ? "Ready (OP)"
    : isDisconnectedCause
      ? "Disconnected"
      : "Out of OP";

  return (
    <div
      role={isRecoveredToOp ? "status" : "alert"}
      className={`mx-6 my-3 shrink-0 rounded-xl border-2 px-5 py-3.5 shadow-md ${
        isRecoveredToOp
          ? "border-emerald-500 bg-emerald-50 text-emerald-950"
          : "border-red-500 bg-red-100 text-red-950"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3.5">
          <div
            className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg text-white ${
              isRecoveredToOp ? "bg-emerald-600" : "bg-red-600"
            }`}
          >
            <Icon
              name={
                isRecoveredToOp
                  ? "lu:CircleCheck"
                  : isDisconnectedCause
                    ? "lu:Unplug"
                    : "lu:TriangleAlert"
              }
              className="size-5"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-bold tracking-wide text-white uppercase ${
                  isRecoveredToOp ? "bg-emerald-600" : "bg-red-600"
                }`}
              >
                {statusBadge}
              </span>
              <span className="text-base font-bold">{title}</span>
              {lastDisconnectTs !== null && (
                <span className="font-mono text-xs opacity-75">
                  {new Date(lastDisconnectTs).toLocaleString()}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm leading-snug opacity-95">{message}</p>
            <p className="mt-1 text-xs font-semibold">
              {isRecoveredToOp
                ? "Terminals ready again (OP) — machine can be started manually."
                : isDiscovering
                  ? "Searching for EtherCAT terminals — check RJ45 cable and machine power."
                  : "Machine controls are locked until all EtherCAT terminals return to OP."}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {!isRecoveredToOp && (
            <TouchButton
              variant="outline"
              icon="lu:RefreshCw"
              isLoading={isReconnecting}
              disabled={isReconnecting}
              onClick={handleReconnect}
              className="border-red-500 bg-white px-4 py-3 text-sm font-semibold text-red-950 hover:bg-red-50"
            >
              Reconnect
            </TouchButton>
          )}
          {isRecoveredToOp && (
            <TouchButton
              variant="outline"
              icon="lu:X"
              onClick={handleDismiss}
              className="border-emerald-500 bg-white px-4 py-3 text-sm font-semibold text-emerald-950 hover:bg-emerald-100"
            >
              Dismiss
            </TouchButton>
          )}
        </div>
      </div>
    </div>
  );
}

export function EthercatDisconnectOverlay() {
  const { isDisconnectedCause } = useEthercatDisturbanceState();
  const { isReconnecting, handleReconnect } = useEthercatReconnectAction();
  const router = useRouter();

  const heading = isDisconnectedCause
    ? "Machine Disconnected — Controls Locked"
    : "EtherCAT Terminal Out of OP — Controls Locked";

  return (
    <div
      data-testid="ethercat-disconnect-overlay"
      className="absolute inset-0 z-30 flex items-center justify-center bg-white/55 p-6 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-lg rounded-2xl border-2 border-red-400 bg-white/95 p-6 text-center shadow-xl">
        <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-red-100 text-red-600">
          <Icon
            name={isDisconnectedCause ? "lu:Unplug" : "lu:Lock"}
            className="size-7"
          />
        </div>
        <h2 className="mt-4 text-lg font-bold text-neutral-900">{heading}</h2>
        <p className="mt-2 text-sm text-neutral-600">
          Controls are temporarily disabled while the EtherCAT connection is
          interrupted so commands cannot fail. Reseat the cable for automatic
          recovery (up to 30&nbsp;s) or trigger a manual reconnect below.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <TouchButton
            variant="destructive"
            icon="lu:RefreshCw"
            isLoading={isReconnecting}
            disabled={isReconnecting}
            onClick={handleReconnect}
            className="px-5 py-3 text-sm font-semibold"
          >
            Reconnect
          </TouchButton>
          <TouchButton
            variant="outline"
            icon="lu:MessageSquareWarning"
            onClick={() =>
              router.navigate({ to: "/_sidebar/setup/troubleshoot" })
            }
            className="bg-white px-5 py-3 text-sm font-semibold"
          >
            Troubleshoot &amp; Logs
          </TouchButton>
        </div>
      </div>
    </div>
  );
}
