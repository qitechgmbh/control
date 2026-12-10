import React, { useRef, useState } from "react";
import { toast } from "sonner";
import { Icon } from "@/components/Icon";
import { TouchButton } from "@/components/touch/TouchButton";
import { mainNamespaceStore, useMainNamespace } from "@/client/mainNamespace";
import { useSocketioStore } from "@/client/socketioStore";
import { restartBackend } from "@/helpers/troubleshoot_helpers";

export function EthercatDisturbanceBanner() {
  const {
    ethercatFramesLost,
    ethercatState,
    lastEthercatDisconnectError,
    lastConnectedMachines,
    isIntentionalPreop,
  } = useMainNamespace();
  const backendConnected = useSocketioStore((s) => s.backendConnected);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const reconnectInFlight = useRef(false);

  if (isIntentionalPreop) {
    return null;
  }

  const allSubdevicesOperational =
    ethercatFramesLost?.data.all_subdevices_operational ?? true;
  const carrierDown = ethercatFramesLost?.data.carrier_down ?? false;
  const stateLower = ethercatState?.data.State.toLowerCase();
  const runtimeLost =
    stateLower === "lost" ||
    (!backendConnected &&
      (lastConnectedMachines.length > 0 ||
        lastEthercatDisconnectError !== null));
  const hasOutOfOp = !allSubdevicesOperational || carrierDown || runtimeLost;

  if (!lastEthercatDisconnectError && !hasOutOfOp) {
    return null;
  }

  const isRecoveredToOp =
    !hasOutOfOp && Boolean(lastEthercatDisconnectError?.recoveredToOp);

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

  const handleDismiss = () => {
    mainNamespaceStore.setState({ lastEthercatDisconnectError: null });
  };

  return (
    <div
      role={isRecoveredToOp ? "status" : "alert"}
      className={`mx-6 mt-4 rounded-xl border px-4 py-3 shadow-xs ${
        isRecoveredToOp
          ? "border-emerald-300 bg-emerald-50 text-emerald-950"
          : "border-red-300 bg-red-50 text-red-950"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Icon
              name={isRecoveredToOp ? "lu:CircleCheck" : "lu:TriangleAlert"}
              className="size-4 shrink-0"
            />
            <span className="text-sm font-semibold">{title}</span>
            {lastEthercatDisconnectError && (
              <span className="font-mono text-xs opacity-75">
                {new Date(lastEthercatDisconnectError.ts).toLocaleString()}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm opacity-90">{message}</p>
          <p className="mt-1.5 text-xs font-medium">
            {isRecoveredToOp
              ? "Terminals ready again (OP) — machine can be started manually."
              : "At least one EtherCAT terminal is outside OP — machine start is locked until all terminals return to OP."}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {!isRecoveredToOp && (
            <TouchButton
              variant="outline"
              icon="lu:RefreshCw"
              isLoading={isReconnecting}
              disabled={isReconnecting}
              onClick={handleReconnect}
              className="bg-white text-sm"
            >
              Reconnect
            </TouchButton>
          )}
          {isRecoveredToOp && (
            <TouchButton
              variant="outline"
              icon="lu:X"
              onClick={handleDismiss}
              className="bg-white text-sm"
            >
              Dismiss
            </TouchButton>
          )}
        </div>
      </div>
    </div>
  );
}
