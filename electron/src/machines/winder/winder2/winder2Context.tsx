import React, { createContext, useContext } from "react";
import { MachineProperties } from "@/machines/types";

/**
 * The winder UI is shared by every winder2 variant (regular, 7031 spool).
 * `Winder2Page` provides which machine and serial the subpages belong to.
 */
type Winder2Machine = {
  machine: MachineProperties;
  serial: string;
};

const Winder2MachineContext = createContext<Winder2Machine | null>(null);

export function Winder2MachineProvider({
  value,
  children,
}: {
  value: Winder2Machine;
  children: React.ReactNode;
}) {
  return (
    <Winder2MachineContext.Provider value={value}>
      {children}
    </Winder2MachineContext.Provider>
  );
}

export function useWinder2Machine(): Winder2Machine {
  const context = useContext(Winder2MachineContext);
  if (!context) {
    throw new Error("useWinder2Machine must be used inside Winder2Page");
  }
  return context;
}
