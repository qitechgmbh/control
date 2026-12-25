import { expect, test } from "vitest";
import { inverterFaultMessage } from "@/machines/extruder/inverterFault";

test("names the motor overload instead of a generic error", () => {
  expect(inverterFaultMessage(0x31)).toMatch(
    /^Motor drew too much current for too long\..*\(Fault code H31\)$/,
  );
});

test("keeps the code of faults without their own message", () => {
  expect(inverterFaultMessage(0xf5)).toBe(
    "Inverter encountered an error. (Fault code HF5)",
  );
});

test("stays generic until the code has been read", () => {
  expect(inverterFaultMessage(null)).toBe("Inverter encountered an error.");
});
