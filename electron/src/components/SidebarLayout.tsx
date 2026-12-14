import { OutsideCorner } from "@/components/OutsideCorner";
import {
  useErroredMachines,
  useLinkLostMachines,
  useMachines,
} from "@/client/useMachines";
import { useSocketioStore } from "@/client/socketioStore";
import { useOnSubpath } from "@/lib/useOnSubpath";
import { restartBackend } from "@/helpers/troubleshoot_helpers";
import {
  Link,
  Outlet,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { Fragment, useEffect, useRef, useState } from "react";
import React from "react";
import { toast } from "sonner";
import { Icon, IconName } from "./Icon";
import { useMainNamespace } from "@/client/mainNamespace";

type SidebarItemContent = {
  link: string;
  activeLink: string;
  icon?: IconName;
  title: string;
};

type SidebarItemProps = SidebarItemContent & {
  isFirst: boolean;
};

export function SidebarItem({
  link,
  icon,
  title,
  isFirst,
  activeLink,
}: SidebarItemProps) {
  const isActive = useOnSubpath(activeLink);
  return (
    <Link
      to={link}
      className={`relative h-18 w-full ${isActive ? "pl-2" : "px-2"}`}
    >
      <div
        className={`text-md relative z-10 flex h-full w-full items-center justify-center gap-2 ${
          isActive ? "rounded-l-lg bg-white pr-2" : "rounded-lg bg-neutral-100"
        }`}
      >
        {icon && <Icon name={icon} />}
        {title}
      </div>
      {isActive && <OutsideCorner rightTop={!isFirst} rightBottom={true} />}
    </Link>
  );
}

// Create a Width Context
const SidebarlessWidthContext = React.createContext<number | null>(null);

// Create a hook to use the width context
export function useSidebarlessWidth() {
  const width = React.useContext(SidebarlessWidthContext);
  if (width === null) {
    throw new Error("useWidth must be used within a WidthProvider");
  }
  return width;
}

export function SidebarLayout() {
  const machines = useMachines();
  const erroredMachines = useErroredMachines();
  const linkLostMachines = useLinkLostMachines();
  const backendConnected = useSocketioStore((s) => s.backendConnected);
  const router = useRouter();
  const routerState = useRouterState();
  const {
    machines: machinesEvent,
    ethercatState,
    ethercatDevices,
    ethercatInterfaceDiscovery,
    lastEthercatDisconnectError,
    isIntentionalPreop,
  } = useMainNamespace();
  const [contentWidth, setContentWidth] = React.useState<number>(0);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const reconnectInFlight = useRef(false);

  const handleLinkLostReconnect = async (machineName: string) => {
    if (reconnectInFlight.current) {
      return;
    }
    reconnectInFlight.current = true;
    setIsReconnecting(true);
    try {
      router.navigate({ to: "/_sidebar/setup/ethercat" });
      const result = await restartBackend();
      if (result.success) {
        toast.success(`Reconnecting ${machineName}...`);
      } else {
        toast.error(`Reconnect failed: ${result.error ?? "unknown error"}`);
      }
    } catch (error) {
      toast.error(`Reconnect failed: ${String(error)}`);
    } finally {
      reconnectInFlight.current = false;
      setIsReconnecting(false);
    }
  };

  // Machine connection guard: redirect to setup if selected machine disconnects
  useEffect(() => {
    // Wait for machines data to be loaded
    if (!machinesEvent?.data) return;

    // Extract serial from current path (e.g., /machines/laser1/12345/control)
    const pathMatch = routerState.location.pathname.match(
      /\/machines\/[^/]+\/(\d+)/,
    );
    if (!pathMatch) return; // Not on a machine page

    // Safety check: ensure pathMatch has at least 2 elements (full match + capture group)
    if (pathMatch.length < 2) {
      console.warn("[ConnectionGuard] Invalid pathMatch structure:", pathMatch);
      return;
    }

    // Parse serial number with error handling
    const serialString = pathMatch[1];
    const serialNumber = parseInt(serialString, 10);

    // Check if parseInt succeeded (NaN means parsing failed)
    if (isNaN(serialNumber)) {
      console.warn(
        `[ConnectionGuard] Failed to parse serial number from "${serialString}"`,
        { pathname: routerState.location.pathname },
      );
      return;
    }

    // Check if machine still exists in the raw machines data
    const machineExists = machinesEvent.data.machines.some(
      (m) => m.machine_identification_unique.serial === serialNumber,
    );

    if (!machineExists) {
      const isEthercatRuntimeLost =
        ethercatState?.data.State.toLowerCase() === "lost" ||
        (lastEthercatDisconnectError?.cause === "runtime_stopped" &&
          !lastEthercatDisconnectError.recoveredToOp);
      router.navigate({
        to: isEthercatRuntimeLost
          ? "/_sidebar/setup/ethercat"
          : "/_sidebar/setup/machines",
      });
    }
  }, [
    machines,
    machinesEvent,
    ethercatState,
    lastEthercatDisconnectError,
    routerState.location.pathname,
    router,
  ]);

  const items: SidebarItemContent[] = [
    ...machines.map((machine) => ({
      link: `/_sidebar/machines/${machine.slug}/${machine.machine_identification_unique.serial}/control`,
      activeLink: `/_sidebar/machines/${machine.slug}/${machine.machine_identification_unique.serial}`,
      title: machine.name,
      icon: machine.icon,
    })),
    ...erroredMachines.map(
      (machine): SidebarItemContent => ({
        link: "/_sidebar/setup/machines",
        activeLink: "/_sidebar/setup/machines",
        title: `${machine.name} (Error)`,
        icon: "lu:TriangleAlert",
      }),
    ),
    {
      link: "/_sidebar/setup/ethercat",
      activeLink: "/_sidebar/setup",
      title: "Setup",
      icon: "lu:Settings2",
    },
  ];

  const ethercatStateLower = ethercatState?.data.State.toLowerCase();
  const isEthercatDiscovering =
    !isIntentionalPreop &&
    !machinesEvent?.data &&
    ethercatInterfaceDiscovery?.data.Discovering === true;
  const isEthercatInitializing =
    !isIntentionalPreop &&
    !machinesEvent?.data &&
    (ethercatDevices?.data.Initializing === true ||
      ethercatStateLower === "booting" ||
      ethercatStateLower === "init" ||
      ethercatStateLower === "preop" ||
      ethercatStateLower === "preoppdi" ||
      ethercatStateLower === "safeop");

  const statusNotice = !backendConnected
    ? "EtherCAT restarting…"
    : isEthercatDiscovering
      ? "Searching for EtherCAT…"
      : isEthercatInitializing
        ? "Initializing EtherCAT…"
        : null;

  // width measuring
  const outletRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (outletRef.current) {
      // Set initial width
      setContentWidth(outletRef.current.offsetWidth);

      // Create a ResizeObserver to track width changes
      const resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          setContentWidth(entry.contentRect.width);
        }
      });

      resizeObserver.observe(outletRef.current);

      // Clean up observer on unmount
      return () => {
        resizeObserver.disconnect();
      };
    }
  }, []);

  return (
    <SidebarlessWidthContext.Provider value={contentWidth}>
      <div className="fixed flex h-full w-48 flex-col bg-neutral-200">
        <div className="flex h-18 flex-col items-center justify-center gap-0 pt-2">
          <div className="font-qitech line-clamp-none text-3xl">QITECH</div>
        </div>
        <div className="flex flex-col gap-2">
          {linkLostMachines.map((machine) => (
            <button
              key={`link-lost-${machine.machine_identification_unique.serial}`}
              type="button"
              disabled={isReconnecting}
              onClick={() => handleLinkLostReconnect(machine.name)}
              title="Reconnect EtherCAT"
              className="relative h-18 w-full px-2 text-left disabled:opacity-60"
            >
              <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 rounded-lg border border-amber-300 bg-amber-50 px-2 text-center text-sm font-medium text-amber-900 hover:bg-amber-100">
                <span className="flex items-center gap-1.5">
                  <Icon
                    name="lu:Unplug"
                    className="size-4! shrink-0 text-amber-600"
                  />
                  <span>{machine.name} (Link Lost)</span>
                </span>
                <span className="text-xs font-normal text-amber-700">
                  {isReconnecting ? "Reconnecting…" : "Click to reconnect"}
                </span>
              </div>
            </button>
          ))}
          {items.map((item, index) => (
            <Fragment key={`${item.link}-${item.title}-${index}`}>
              <SidebarItem
                {...item}
                isFirst={index === 0 && linkLostMachines.length === 0}
              />
            </Fragment>
          ))}
          {statusNotice && (
            <div className="mx-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-center text-xs font-medium text-amber-800">
              {statusNotice}
            </div>
          )}
        </div>
      </div>
      <div className="ml-48" ref={outletRef}>
        <Outlet />
      </div>
    </SidebarlessWidthContext.Provider>
  );
}
