import React, { useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { Alert } from "@/components/feedback/Alert";
import { Icon } from "@/components/icons/Icon";
import { MachineStandbyButton } from "@/components/feedback/MachineStandbyButton";
import { TouchButton } from "@/components/touch/TouchButton";
import {
  EthercatDisturbanceCause,
  FRAME_LOSS_IN_OP_MESSAGE,
  TERMINAL_OUT_OF_OP_MESSAGE,
  TERMINAL_OUT_OF_OP_TITLE,
} from "@/client/ethercatDisconnectNotice";
import { mainNamespaceStore, useMainNamespace } from "@/client/mainNamespace";
import { useSocketioStore } from "@/client/socketioStore";
import { restartBackend } from "@/helpers/troubleshoot_helpers";
import { machineProperties } from "@/machines/properties";

const MACHINE_ROUTE_PATTERN = /\/machines\/([^/]+)\/(\d+)(?:\/([^/]+))?/;
const READ_ONLY_MACHINE_TABS = new Set(["manual", "graphs", "graph"]);

export type EthercatDisturbancePhase =
  | "healthy"
  | "bridging"
  | "restarting"
  | "searching"
  | "recovered";

export interface EthercatDisturbanceState {
  phase: EthercatDisturbancePhase;
  noticeCause: EthercatDisturbanceCause | null;
  stateLower: string | undefined;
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

export function isSerialOnlyMachine(slug: string | undefined): boolean {
  return machineProperties.some(
    (machine) => machine.slug === slug && machine.modbus_rtu === true,
  );
}

export function isSerialOnlyMachinePage(pathname: string): boolean {
  return isSerialOnlyMachine(pathname.match(MACHINE_ROUTE_PATTERN)?.[1]);
}

export function shouldLockMachinePageForEthercatDisconnect(
  pathname: string,
  isIntentionalPreop: boolean,
  hasOutOfOp: boolean,
  runtimeLost: boolean,
): boolean {
  if (isIntentionalPreop || !hasOutOfOp) {
    return false;
  }
  const match = pathname.match(MACHINE_ROUTE_PATTERN);
  if (!match) {
    return false;
  }
  if (isSerialOnlyMachine(match[1]) && !runtimeLost) {
    return false;
  }
  const tab = match[3]?.toLowerCase();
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
  const hasFramesLostReport = ethercatFramesLost !== null;
  const isDiscovering = ethercatInterfaceDiscovery?.data.Discovering === true;
  const allSubdevicesOperational =
    busIsOp && (ethercatFramesLost?.data.all_subdevices_operational ?? false);
  const carrierDown = ethercatFramesLost?.data.carrier_down ?? false;
  const runtimeLost =
    stateLower === "lost" ||
    (!backendConnected &&
      (lastConnectedMachines.length > 0 ||
        lastEthercatDisconnectError !== null));
  const hasConfirmedSubdeviceFault =
    busIsOp && hasFramesLostReport && !allSubdevicesOperational;
  const hasOutOfOp =
    carrierDown ||
    runtimeLost ||
    hasConfirmedSubdeviceFault ||
    (lastEthercatDisconnectError !== null && !allSubdevicesOperational);
  const isRecoveredToOp =
    busIsOp &&
    allSubdevicesOperational &&
    !carrierDown &&
    !runtimeLost &&
    Boolean(lastEthercatDisconnectError?.recoveredToOp);
  const phase: EthercatDisturbancePhase = isIntentionalPreop
    ? "healthy"
    : isRecoveredToOp
      ? "recovered"
      : !hasOutOfOp
        ? "healthy"
        : runtimeLost
          ? "restarting"
          : !busIsOp ||
              isDiscovering ||
              lastEthercatDisconnectError?.cause === "runtime_stopped"
            ? "searching"
            : "bridging";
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
      : runtimeLost
        ? "EtherCAT Connection Lost"
        : TERMINAL_OUT_OF_OP_TITLE);

  const message =
    lastEthercatDisconnectError?.message ??
    (carrierDown
      ? "Physical Ethernet link dropped. Check connectors and cabling."
      : runtimeLost
        ? "Backend connection lost. Waiting for automatic reconnection."
        : TERMINAL_OUT_OF_OP_MESSAGE);

  return {
    phase,
    noticeCause: lastEthercatDisconnectError?.cause ?? null,
    stateLower,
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

export function EthercatDisturbanceBanner({
  hideAction = false,
  mentionLock = true,
}: {
  hideAction?: boolean;
  mentionLock?: boolean;
} = {}) {
  const state = useEthercatDisturbanceState();
  const { isReconnecting, handleReconnect } = useEthercatReconnectAction();

  if (!state.shouldShowBanner) {
    return null;
  }

  const {
    phase,
    noticeCause,
    stateLower,
    carrierDown,
    isDiscovering,
    title,
    message,
    lastDisconnectTs,
  } = state;

  const handleDismiss = () => {
    mainNamespaceStore.setState({ lastEthercatDisconnectError: null });
  };

  if (phase === "recovered") {
    const isInOpFrameLoss =
      noticeCause === "frame_loss" && message === FRAME_LOSS_IN_OP_MESSAGE;
    const recoveredBody = isInOpFrameLoss
      ? message
      : noticeCause === "runtime_stopped"
        ? "Terminals ready again (OP) — machines restarted in Standby and can be started manually."
        : "Terminals ready again (OP) — machine can be started manually.";

    return (
      <div className="mx-6 mt-4 shrink-0">
        <Alert
          variant={isInOpFrameLoss ? "warning" : "success"}
          role="status"
          icon={isInOpFrameLoss ? "lu:TriangleAlert" : "lu:CircleCheck"}
          title={isInOpFrameLoss ? title : "Connection Restored"}
          action={
            <TouchButton
              variant="outline"
              icon="lu:X"
              onClick={handleDismiss}
              className="bg-white px-4 py-3 text-sm"
            >
              Dismiss
            </TouchButton>
          }
        >
          {recoveredBody}
        </Alert>
      </div>
    );
  }

  const activeSubline =
    phase === "restarting"
      ? "Check cable and machine power — reconnecting automatically while controls stay locked."
      : phase === "searching"
        ? isDiscovering || stateLower === undefined
          ? "Searching for EtherCAT terminals. Check cable and machine power."
          : "EtherCAT terminals found. Initializing bus to OP..."
        : carrierDown
          ? `Waiting for automatic reconnection.${mentionLock ? " Machine controls stay locked until all terminals return to OP." : ""}`
          : `${noticeCause === "link_drop" ? "Link restored. " : ""}Recovering EtherCAT terminals to OP${mentionLock ? "; machine controls stay locked." : "."}`;

  return (
    <div className="mx-6 mt-4 shrink-0">
      <Alert
        variant="error"
        role="alert"
        icon="lu:TriangleAlert"
        title={title}
        titleMeta={
          lastDisconnectTs !== null ? (
            <span className="text-muted-foreground font-mono text-xs font-normal">
              {new Date(lastDisconnectTs).toLocaleTimeString()}
            </span>
          ) : undefined
        }
        action={
          hideAction ? undefined : (
            <TouchButton
              variant="outline"
              icon="lu:RefreshCw"
              isLoading={isReconnecting}
              disabled={isReconnecting}
              onClick={handleReconnect}
              className="bg-white px-4 py-3 text-sm"
            >
              Reconnect
            </TouchButton>
          )
        }
      >
        <div className="space-y-0.5">
          <p>{message}</p>
          <p className="text-muted-foreground text-xs">{activeSubline}</p>
        </div>
      </Alert>
    </div>
  );
}

export function EthercatDisconnectOverlay({ pathname }: { pathname: string }) {
  const { isDisconnectedCause, phase, runtimeLost } =
    useEthercatDisturbanceState();
  const { isReconnecting, handleReconnect } = useEthercatReconnectAction();
  const router = useRouter();
  const machineRoute = pathname.match(MACHINE_ROUTE_PATTERN);

  const isRestartingOrWaiting = phase === "restarting" || phase === "searching";
  const heading = isDisconnectedCause
    ? "EtherCAT Connection Interrupted"
    : TERMINAL_OUT_OF_OP_TITLE;

  const description = isRestartingOrWaiting
    ? "Machine controls remain locked while EtherCAT reconnects automatically (machines reset to Standby). Check cable and machine power, or press Reconnect."
    : "Machine controls are locked until all EtherCAT terminals return to OP. Check the cable for automatic reconnection, or press Reconnect.";

  return (
    <div
      data-testid="ethercat-disconnect-overlay"
      className="absolute inset-0 z-30 flex items-center justify-center bg-white/55 p-6"
    >
      <div className="w-full max-w-lg rounded-lg border border-neutral-200 bg-white p-6 shadow-lg">
        <div className="flex items-center gap-2 text-lg leading-none font-semibold text-neutral-900">
          <Icon
            name={isDisconnectedCause ? "lu:Unplug" : "lu:TriangleAlert"}
            className="size-5! shrink-0 text-red-600"
          />
          <h2>{heading}</h2>
        </div>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
          {description}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {machineRoute && (
            <MachineStandbyButton
              slug={machineRoute[1]}
              serial={Number(machineRoute[2])}
              runtimeLost={runtimeLost}
            />
          )}
          <TouchButton
            variant="outline"
            icon="lu:MessageSquareWarning"
            onClick={() =>
              router.navigate({ to: "/_sidebar/setup/troubleshoot" })
            }
            className="px-4 py-3 text-sm"
          >
            Troubleshoot
          </TouchButton>
          <TouchButton
            variant="default"
            icon="lu:RefreshCw"
            isLoading={isReconnecting}
            disabled={isReconnecting}
            onClick={handleReconnect}
            className="px-4 py-3 text-sm"
          >
            Reconnect
          </TouchButton>
        </div>
      </div>
    </div>
  );
}
