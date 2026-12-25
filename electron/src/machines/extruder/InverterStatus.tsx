import React from "react";
import { StatusBadge } from "@/control/StatusBadge";
import { inverterFaultMessage } from "./inverterFault";

type Props = {
  status:
    | {
        running: boolean;
        overload_warning: boolean;
        fault_occurence: boolean;
        fault_code: number | null;
        motor_thermal_warning: boolean;
        inverter_thermal_warning: boolean;
      }
    | undefined;
};

/** Most severe condition first, so a fault is never hidden behind a warning. */
export function InverterStatus({ status }: Props) {
  if (!status) return null;

  if (status.fault_occurence) {
    return (
      <StatusBadge variant="error">
        {inverterFaultMessage(status.fault_code)} Press Reset Inverter in
        Config. If the issue persists, activate the extruder emergency stop to
        reset the inverter.
      </StatusBadge>
    );
  }

  if (status.motor_thermal_warning) {
    return (
      <StatusBadge variant="warning">
        Motor is close to overload and will be switched off soon. Reduce the
        load.
      </StatusBadge>
    );
  }

  if (status.inverter_thermal_warning) {
    return (
      <StatusBadge variant="warning">
        Inverter is close to overload and will switch off soon. Reduce the load.
      </StatusBadge>
    );
  }

  if (status.overload_warning) {
    return (
      <StatusBadge variant="warning">
        Motor current is too high, so the inverter is slowing the motor down.
        Reduce the load.
      </StatusBadge>
    );
  }

  return (
    <StatusBadge variant="success">
      {status.running ? "Running" : "Healthy"}
    </StatusBadge>
  );
}
