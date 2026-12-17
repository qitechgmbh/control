/**
 * Operator messages for the fault codes of the Mitsubishi FR-CS80 inverter
 * (instruction manual, "List of fault indications").
 */
const COOL_DOWN = "Reduce the load and let it cool down before resetting.";

const FAULT_MESSAGES: Record<number, string> = {
  16: "Motor current spiked while accelerating. Check that the screw is not blocked.",
  17: "Motor current spiked while running. Check that the screw is not blocked.",
  18: "Motor current spiked while slowing down. Check that the screw is not blocked.",
  32: "Inverter voltage was too high while accelerating.",
  33: "Inverter voltage was too high while running.",
  34: "Inverter voltage was too high while slowing down.",
  48: `Inverter was overloaded for too long. ${COOL_DOWN}`,
  49: `Motor drew too much current for too long. ${COOL_DOWN}`,
  64: `Inverter is too hot. Check the cabinet cooling. ${COOL_DOWN}`,
  81: "Supply voltage of the inverter was too low.",
  82: "A phase of the inverter's power supply is missing.",
  96: "Motor was stopped because the load was too high. Check that the screw is not blocked.",
  128: "Ground fault in the motor or its cable.",
  129: "A phase between the inverter and the motor is missing.",
  144: "The motor's temperature protection tripped. Let the motor cool down before resetting.",
  177: "Inverter lost communication with the control.",
};

/** `code` is null until the backend has read it from the inverter. */
export function inverterFaultMessage(code: number | null): string {
  if (code === null) return "Inverter encountered an error.";

  const message = FAULT_MESSAGES[code] ?? "Inverter encountered an error.";
  const hex = code.toString(16).toUpperCase().padStart(2, "0");
  return `${message} (Fault code H${hex})`;
}
