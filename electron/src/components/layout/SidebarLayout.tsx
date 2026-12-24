import { OutsideCorner } from "@/components/layout/OutsideCorner";
import {
  useErroredMachines,
  useLinkLostMachines,
  useMachines,
} from "@/client/useMachines";
import { useSocketioStore } from "@/client/socketioStore";
import { useOnSubpath } from "@/lib/useOnSubpath";
import {
  Link,
  Outlet,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { Fragment, useEffect } from "react";
import React from "react";
import { Icon, IconName } from "../icons/Icon";
import { useMainNamespace } from "@/client/mainNamespace";
import {
  isSerialOnlyMachine,
  useEthercatDisturbanceState,
} from "@/components/feedback/EthercatDisturbanceBanner";

type SidebarItemContent = {
  link: string;
  activeLink: string;
  icon?: IconName;
  title: string;
  statusLabel?: string;
  statusIcon?: IconName;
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
  statusLabel,
  statusIcon,
}: SidebarItemProps) {
  const isActive = useOnSubpath(activeLink);
  return (
    <Link
      to={link}
      className={`relative h-18 w-full ${isActive ? "pl-2" : "px-2"}`}
    >
      <div
        className={`text-md relative z-10 flex h-full w-full flex-col items-center justify-center gap-0.5 px-2 ${
          isActive ? "rounded-l-lg bg-white pr-2" : "rounded-lg bg-neutral-100"
        }`}
      >
        <span className="flex items-center justify-center gap-2">
          {icon && <Icon name={icon} />}
          <span>{title}</span>
        </span>
        {statusLabel && (
          <span className="flex items-center gap-1 text-xs font-medium text-red-600">
            {statusIcon && (
              <Icon name={statusIcon} className="size-3.5! shrink-0" />
            )}
            <span>{statusLabel}</span>
          </span>
        )}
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
    isIntentionalPreop,
  } = useMainNamespace();
  const { hasOutOfOp, isDisconnectedCause, runtimeLost } =
    useEthercatDisturbanceState();
  const [contentWidth, setContentWidth] = React.useState<number>(0);

  // Machine connection guard: redirect to setup if selected machine genuinely disappears
  // while EtherCAT is healthy (never kick the operator off the blurred machine page during an outage).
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
      if (!isIntentionalPreop && hasOutOfOp) {
        return;
      }
      router.navigate({
        to: isIntentionalPreop
          ? "/_sidebar/setup/ethercat"
          : "/_sidebar/setup/machines",
      });
    }
  }, [
    machines,
    machinesEvent,
    hasOutOfOp,
    isIntentionalPreop,
    routerState.location.pathname,
    router,
  ]);

  const sidebarMachines = machines.length > 0 ? machines : linkLostMachines;
  const machineStatusLabel =
    !isIntentionalPreop && hasOutOfOp
      ? isDisconnectedCause
        ? "Link Lost"
        : "Out of OP"
      : undefined;
  const machineStatusIcon: IconName | undefined = machineStatusLabel
    ? isDisconnectedCause
      ? "lu:Unplug"
      : "lu:TriangleAlert"
    : undefined;

  const items: SidebarItemContent[] = [
    ...sidebarMachines.map((machine) => {
      const isAvailable =
        machines.length > 0 &&
        !runtimeLost &&
        isSerialOnlyMachine(machine.slug);
      return {
        link: `/_sidebar/machines/${machine.slug}/${machine.machine_identification_unique.serial}/control`,
        activeLink: `/_sidebar/machines/${machine.slug}/${machine.machine_identification_unique.serial}`,
        title: machine.name,
        icon: machine.icon,
        statusLabel: isAvailable ? undefined : machineStatusLabel,
        statusIcon: isAvailable ? undefined : machineStatusIcon,
      };
    }),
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
    ? "Reconnecting EtherCAT…"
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
          {items.map((item, index) => (
            <Fragment key={`${item.link}-${item.title}-${index}`}>
              <SidebarItem {...item} isFirst={index === 0} />
            </Fragment>
          ))}
          {statusNotice && (
            <div className="mx-2 rounded-lg border border-neutral-300 bg-neutral-100 px-3 py-2 text-center text-xs font-medium text-neutral-600">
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
