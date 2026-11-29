export interface EthercatDisconnectError {
  message: string;
  ts: number;
}

export type EthercatDisconnectNoticeEvent =
  | { kind: "devices_error"; message: string; ts: number }
  | { kind: "devices_done" }
  | { kind: "state"; state: string };

export function resolveEthercatDisconnectError(
  current: EthercatDisconnectError | null,
  event: EthercatDisconnectNoticeEvent,
): EthercatDisconnectError | null {
  switch (event.kind) {
    case "devices_error":
      return { message: event.message, ts: event.ts };
    case "devices_done":
      return null;
    case "state":
      return event.state.toLowerCase() === "op" ? null : current;
  }
}
