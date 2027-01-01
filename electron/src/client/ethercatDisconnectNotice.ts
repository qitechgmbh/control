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

const LINK_DROP_TITLE = "EtherCAT Link Drop (Cable / Connector)";
const LINK_DROP_MESSAGE =
  "Physical Ethernet link dropped. Check connectors and cabling. Active machines switched to Standby / Heat.";
const FRAME_LOSS_TITLE = "EtherCAT Frame Losses";
export const FRAME_LOSS_IN_OP_MESSAGE =
  "EtherCAT frame losses detected while link stayed up (bus remained in OP).";
const FRAME_LOSS_OUT_OF_OP_MESSAGE =
  "EtherCAT frame losses detected while link stayed up. Active machines switched to Standby / Heat.";
export const TERMINAL_OUT_OF_OP_TITLE = "EtherCAT Terminal Out of OP";
export const TERMINAL_OUT_OF_OP_MESSAGE =
  "One or more EtherCAT terminals left OP. Active machines switched to Standby / Heat.";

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
        ? "EtherCAT Link Lost"
        : "EtherCAT Connection Lost";
      const message = isLinkDrop
        ? "Link dropped (> 30 s or power-cycle). Restarting EtherCAT session; machines reset to Standby."
        : event.message;
      const shouldToast =
        current === null ||
        current.recoveredToOp ||
        current.cause === "frame_loss";
      return {
        next: {
          cause: "runtime_stopped",
          title,
          message,
          ts: event.ts,
          recoveredToOp: false,
        },
        toast: shouldToast ? { title, description: message } : undefined,
      };
    }

    case "devices_done":
      return { next: current };

    case "state": {
      const isOp = event.state.toLowerCase() === "op";
      if (isOp) {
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
      const { prev, next: payload, ts, busIsOp } = event;
      const isOperationalNow =
        busIsOp && !payload.carrier_down && payload.all_subdevices_operational;

      if (current?.cause === "runtime_stopped" && !current.recoveredToOp) {
        if (isOperationalNow) {
          return {
            next: {
              ...current,
              recoveredToOp: true,
            },
          };
        }
        return { next: current };
      }

      const prevLinkDrops = prev?.link_drops_total ?? payload.link_drops_total;
      const prevTotal = prev?.total ?? payload.total;
      const prevCarrierDown = prev?.carrier_down ?? false;
      const prevAllOp = prev?.all_subdevices_operational ?? false;

      const linkDropTriggered =
        (payload.carrier_down && !prevCarrierDown) ||
        payload.link_drops_total > prevLinkDrops;

      const frameLossTriggered =
        !payload.carrier_down &&
        payload.link_drops_total === prevLinkDrops &&
        (payload.total > prevTotal ||
          (busIsOp && !payload.all_subdevices_operational && prevAllOp));

      if (linkDropTriggered) {
        const shouldToast =
          current === null ||
          current.cause !== "link_drop" ||
          current.recoveredToOp;
        return {
          next: {
            cause: "link_drop",
            title: LINK_DROP_TITLE,
            message: LINK_DROP_MESSAGE,
            ts,
            recoveredToOp: isOperationalNow,
          },
          toast: shouldToast
            ? { title: LINK_DROP_TITLE, description: LINK_DROP_MESSAGE }
            : undefined,
        };
      }

      if (frameLossTriggered) {
        const hasLostFrames =
          payload.total > prevTotal || current?.title === FRAME_LOSS_TITLE;
        const title = hasLostFrames
          ? FRAME_LOSS_TITLE
          : TERMINAL_OUT_OF_OP_TITLE;
        const message = isOperationalNow
          ? FRAME_LOSS_IN_OP_MESSAGE
          : hasLostFrames
            ? FRAME_LOSS_OUT_OF_OP_MESSAGE
            : TERMINAL_OUT_OF_OP_MESSAGE;
        const isOngoingInOpFrameLoss =
          isOperationalNow && current?.cause === "frame_loss";
        const shouldToast =
          current === null ||
          (current.recoveredToOp && !isOngoingInOpFrameLoss);
        if (
          current &&
          current.cause === "link_drop" &&
          !current.recoveredToOp
        ) {
          return {
            next: isOperationalNow
              ? {
                  ...current,
                  recoveredToOp: true,
                }
              : current,
          };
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
              current.title === FRAME_LOSS_TITLE
                ? FRAME_LOSS_OUT_OF_OP_MESSAGE
                : current.message,
            recoveredToOp: false,
          },
        };
      }

      return { next: current };
    }
  }
}
