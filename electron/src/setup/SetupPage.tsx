import { Topbar } from "@/components/layout/Topbar";
import React from "react";

export function SetupPage() {
  return (
    <Topbar
      pathname="/_sidebar/setup"
      items={[
        {
          link: "machines",
          activeLink: "machines",
          title: "Machines",
          icon: "lu:Factory",
        },
        {
          link: "ethercat",
          activeLink: "ethercat",
          title: "EtherCat",
          icon: "lu:EthernetPort",
        },
        {
          link: "modbus",
          activeLink: "modbus",
          title: "Modbus",
          icon: "lu:Usb",
        },
        {
          link: "database",
          activeLink: "database",
          title: "Database",
          icon: "lu:Database",
        },
        {
          link: "update/choose-version",
          activeLink: "update",
          title: "Update",
          icon: "lu:CircleFadingArrowUp",
        },
        {
          link: "troubleshoot",
          activeLink: "troubleshoot",
          title: "Troubleshoot",
          icon: "lu:MessageSquareWarning",
        },
        {
          link: "manual",
          activeLink: "manual",
          title: "Manual",
          icon: "lu:BookOpen",
        },
      ]}
    />
  );
}
