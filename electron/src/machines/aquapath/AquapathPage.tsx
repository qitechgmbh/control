import { Topbar } from "@/components/layout/Topbar";
import { useParams } from "@tanstack/react-router";
import React from "react";
import { AquapathVariant } from "./variants";

export function AquapathPage({ variant }: { variant: AquapathVariant }) {
  const { serial } = useParams({ strict: false });
  return (
    <Topbar
      pathname={`/_sidebar/machines/${variant.properties.slug}/${serial}`}
      items={[
        {
          link: "control",
          activeLink: "control",
          title: "Control",
          icon: "lu:CirclePlay",
        },
        {
          link: "graph",
          title: "Graph",
          icon: "lu:ChartSpline",
          activeLink: "graph",
        },
        {
          link: "settings",
          title: "Config",
          icon: "lu:Settings",
          activeLink: "settings",
        },
        {
          link: "manual",
          title: "Manual",
          icon: "lu:BookOpen",
          activeLink: "manual",
        },
      ]}
    />
  );
}
