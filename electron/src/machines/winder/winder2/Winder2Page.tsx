import { Topbar } from "@/components/layout/Topbar";
import { MachineProperties } from "@/machines/types";
import { useParams } from "@tanstack/react-router";
import React from "react";
import { Winder2MachineProvider } from "./winder2Context";

/** Layout for every winder2 variant; `machine` selects which one. */
export function Winder2Page({ machine }: { machine: MachineProperties }) {
  const { serial } = useParams({ strict: false }) as { serial: string };
  return (
    <Winder2MachineProvider value={{ machine, serial }}>
      <Topbar
        pathname={`/_sidebar/machines/${machine.slug}/${serial}`}
        items={[
          {
            link: "control",
            activeLink: "control",
            title: "Control",
            icon: "lu:CirclePlay",
          },
          {
            link: "graphs",
            activeLink: "graphs",
            title: "Graphs",
            icon: "lu:ChartSpline",
          },
          {
            link: "settings",
            activeLink: "settings",
            title: "Config",
            icon: "lu:Settings",
          },
          {
            link: "manual",
            activeLink: "manual",
            title: "Manual",
            icon: "lu:BookOpen",
          },
          {
            link: "presets",
            activeLink: "presets",
            title: "Presets",
            icon: "lu:Save",
          },
        ]}
      />
    </Winder2MachineProvider>
  );
}
