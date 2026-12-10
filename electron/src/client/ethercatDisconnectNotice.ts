export type EthercatDisturbanceCause =
  | "link_drop"
  | "frame_loss"
  | "runtime_stopped";

export interface EthercatDisconnectError {
  cause: EthercatDisturbanceCause;
  title: string;
  message: string;
  ts: number;
  recoveredToOp: boolean;
}

export interface EthercatFramesLostSummary {
  total: number;
  last_consecutive: number;
  last_failed_at: number | null;
  frame_losses_total: number;
  rescued_retries_total: number;
  link_drops_total: number;
  carrier_down: boolean;
  all_subdevices_operational: boolean;
}

export type EthercatDisconnectNoticeEvent =
  | { kind: "devices_error"; message: string; ts: number }
  | { kind: "devices_done" }
  | {
      kind: "state";
      state: string;
      allSubdevicesOperational?: boolean;
      carrierDown?: boolean;
    }
  | {
      kind: "frames_lost";
      prev: EthercatFramesLostSummary | null;
      next: EthercatFramesLostSummary;
      ts: number;
      busIsOp: boolean;
    }
  | { kind: "dismiss" };

export interface ResolveEthercatNoticeResult {
  next: EthercatDisconnectError | null;
  toast?: {
    title: string;
    description: string;
  };
}

export function resolveEthercatDisconnectNotice(
  current: EthercatDisconnectError | null,
  event: EthercatDisconnectNoticeEvent,
): ResolveEthercatNoticeResult {
  switch (event.kind) {
    case "dismiss":
      return { next: null };

    case "devices_error": {
      const isLinkDrop = current?.cause === "link_drop";
      const title = isLinkDrop
        ? "EtherCAT Link Lost — Runtime Stopped"
        : "EtherCAT Runtime Stopped";
      const message = isLinkDrop
        ? `Physical Ethernet link dropped (> 30 s). ${event.message}`
        : event.message;
      return {
        next: {
          cause: "runtime_stopped",
          title,
          message,
          ts: event.ts,
          recoveredToOp: false,
        },
        toast: { title, description: message },
      };
    }

    case "devices_done":
      return {
        next: current?.cause === "runtime_stopped" ? null : current,
      };

    case "state": {
      const isOp = event.state.toLowerCase() === "op";
      if (isOp) {
        if (current?.cause === "runtime_stopped") {
          return { next: null };
        }
        if (
          current &&
          !current.recoveredToOp &&
          event.allSubdevicesOperational === true &&
          event.carrierDown !== true
        ) {
          return {
            next: {
              ...current,
              recoveredToOp: true,
            },
          };
        }
        return { next: current };
      }
      if (current?.recoveredToOp) {
        return {
          next: {
            ...current,
            recoveredToOp: false,
          },
        };
      }
      return { next: current };
    }

    case "frames_lost": {
      if (current?.cause === "runtime_stopped") {
        return { next: current };
      }

      const { prev, next: payload, ts, busIsOp } = event;
      const prevLinkDrops = prev?.link_drops_total ?? 0;
      const prevTotal = prev?.total ?? 0;
      const prevCarrierDown = prev?.carrier_down ?? false;
      const prevAllOp = prev?.all_subdevices_operational ?? false;
      const isOperationalNow =
        busIsOp && !payload.carrier_down && payload.all_subdevices_operational;

      const linkDropTriggered =
        (payload.carrier_down && !prevCarrierDown) ||
        payload.link_drops_total > prevLinkDrops;

      const frameLossTriggered =
        !payload.carrier_down &&
        payload.link_drops_total === prevLinkDrops &&
        (payload.total > prevTotal ||
          (busIsOp && !payload.all_subdevices_operational && prevAllOp));

      if (linkDropTriggered) {
        const title = "EtherCAT Link Drop (Cable / Connector)";
        const message =
          "Physical Ethernet link dropped on the EtherCAT port. Check RJ45 connectors and cabling. Active machines switched to safe Standby / Heat mode.";
        const shouldToast =
          current === null ||
          current.cause !== "link_drop" ||
          current.recoveredToOp;
        return {
          next: {
            cause: "link_drop",
            title,
            message,
            ts,
            recoveredToOp: isOperationalNow,
          },
          toast: shouldToast ? { title, description: message } : undefined,
        };
      }

      if (frameLossTriggered) {
        const title = "EtherCAT Frame Losses";
        const message = isOperationalNow
          ? "EtherCAT frame losses occurred while Ethernet link remained up (bus stayed in OP)."
          : "EtherCAT frame losses occurred while Ethernet link remained up. Active machines switched to safe Standby / Heat mode.";
        const shouldToast = current === null || current.recoveredToOp;
        if (
          current &&
          current.cause === "link_drop" &&
          !current.recoveredToOp
        ) {
          return { next: current };
        }
        return {
          next: {
            cause: "frame_loss",
            title,
            message,
            ts,
            recoveredToOp: isOperationalNow,
          },
          toast: shouldToast ? { title, description: message } : undefined,
        };
      }

      if (current && isOperationalNow && !current.recoveredToOp) {
        return {
          next: {
            ...current,
            recoveredToOp: true,
          },
        };
      }

      if (current && !isOperationalNow && current.recoveredToOp) {
        return {
          next: {
            ...current,
            message:
              current.cause === "frame_loss"
                ? "EtherCAT frame losses occurred while Ethernet link remained up. Active machines switched to safe Standby / Heat mode."
                : current.message,
            recoveredToOp: false,
          },
        };
      }

      return { next: current };
    }
  }
}

export function resolveEthercatDisconnectError(
  current: EthercatDisconnectError | null,
  event: EthercatDisconnectNoticeEvent,
): EthercatDisconnectError | null {
  return resolveEthercatDisconnectNotice(current, event).next;
}
