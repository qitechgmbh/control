"use client";
import React, { Fragment } from "react";
import { OutsideCorner } from "./OutsideCorner";
import { BackButton } from "./BackButton";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useOnSubpath } from "@/lib/useOnSubpath";
import { Icon, IconName } from "../icons/Icon";
import { FullscreenButton } from "./FullscreenButton";
import { useSidebarlessWidth } from "./SidebarLayout";
import {
  EthercatDisconnectOverlay,
  EthercatDisturbanceBanner,
  isSerialOnlyMachinePage,
  shouldLockMachinePageForEthercatDisconnect,
  useEthercatDisturbanceState,
} from "@/components/feedback/EthercatDisturbanceBanner";

export type TopbarItemContent = {
  link: string;
  activeLink: string;
  icon?: IconName;
  title: string;
};

type TopbarItemProps = TopbarItemContent;
export function TopbarItem({ icon, title, link, activeLink }: TopbarItemProps) {
  const isActive = useOnSubpath(activeLink);
  return (
    <Link className={`relative h-full ${isActive ? "" : "pb-2"}`} to={link}>
      <div
        className={`text-md relative z-10 flex h-full items-center justify-center gap-2 px-6 ${
          isActive ? "rounded-t-lg bg-white pb-2" : "rounded-lg bg-neutral-100"
        }`}
      >
        {icon && <Icon name={icon} />}
        {title}
      </div>
      <OutsideCorner bottomLeft={isActive} bottomRight={isActive} />
    </Link>
  );
}

type TopbarProps = {
  items: TopbarItemContent[];
  pathname: string;
};

export function Topbar({ items, pathname }: TopbarProps) {
  const sidebarlessWidth = useSidebarlessWidth();
  const currentPathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const { isIntentionalPreop, hasOutOfOp, runtimeLost } =
    useEthercatDisturbanceState();
  const isContentLocked = shouldLockMachinePageForEthercatDisconnect(
    currentPathname,
    isIntentionalPreop,
    hasOutOfOp,
    runtimeLost,
  );

  return (
    <div className="flex h-screen w-full flex-col">
      <div
        className="fixed top-0 flex h-18 gap-2 bg-neutral-200 pt-2 pr-2"
        // 50 is below popup dialogs
        style={{ zIndex: 50, width: sidebarlessWidth }}
      >
        <div className="flexflex-col z-10 pb-2">
          <BackButton />
        </div>
        {items.map((item, index) => {
          let link = item.link;
          if (!item.link.startsWith("/")) {
            link = pathname + "/" + item.link;
          }
          let activelink = item.activeLink;
          if (!item.activeLink.startsWith("/")) {
            activelink = pathname + "/" + item.activeLink;
          }
          return (
            <Fragment key={index}>
              <TopbarItem {...item} link={link} activeLink={activelink} />
            </Fragment>
          );
        })}
        <div className="flex-grow" />
        <FullscreenButton />
      </div>

      <div className="mt-18 flex min-h-0 flex-1 flex-col">
        <EthercatDisturbanceBanner
          hideAction={isContentLocked}
          mentionLock={!isSerialOnlyMachinePage(currentPathname)}
        />
        <div className="relative min-h-0 flex-1">
          <div
            className={`h-full overflow-y-auto transition-[opacity,filter] duration-150 ${
              isContentLocked
                ? "pointer-events-none opacity-45 blur-[2px] select-none"
                : ""
            }`}
            aria-hidden={isContentLocked || undefined}
            inert={isContentLocked || undefined}
          >
            <Outlet />
          </div>
          {isContentLocked && (
            <EthercatDisconnectOverlay pathname={currentPathname} />
          )}
        </div>
      </div>
    </div>
  );
}
