import { Page } from "@/components/layout/Page";
import { RefreshIndicator } from "@/components/feedback/RefreshIndicator";
import { SectionTitle } from "@/components/layout/SectionTitle";
import { MyTable } from "@/components/display/Table";
import { EthercatVendorId, Hex, Value } from "@/components/display/Value";
import {
  ColumnDef,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import React, { useMemo } from "react";
import { DeviceEepromDialog, isDeviceAssigned } from "./DeviceEepromDialog";
import { getMachineProperties } from "@/machines/properties";
import { DeviceRoleComponent } from "@/components/display/DeviceRole";
import {
  EthercatDevicesEventData,
  useMainNamespace,
} from "@/client/mainNamespace";
import { useBackendConnected } from "@/client/socketioStore";
import { EthercatEnabledToggle } from "./EthercatEnabledToggle";
import { useEthercatFramesLostHistory } from "@/client/ethercatFramesLostHistory";
import {
  BigGraph,
  GraphControlPanel,
  useGraphSync,
  type GraphConfig,
} from "@/components/graph";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
} from "@/components/ui/table";

const FRAME_SKIPS_GRAPH_CONFIG: GraphConfig = {
  title: "EtherCAT Link Drops & Frame Losses",
  icon: "lu:Activity",
  defaultTimeWindow: 60 * 1000,
  exportFilename: "ethercat_frame_skips",
  colors: {
    primary: "#ef4444",
    grid: "#e2e8f0",
    background: "#ffffff",
  },
};

const renderIntegerValue = (value: number) =>
  Math.max(0, Math.round(value)).toString();

function EthercatFrameSkipsSection({
  frameLossesTotal,
  rescuedRetriesTotal,
  linkDropsTotal,
  carrierDown,
}: {
  frameLossesTotal: number;
  rescuedRetriesTotal: number;
  linkDropsTotal: number;
  carrierDown: boolean;
}) {
  const { framesLostPerSec, maxConsecutivePerSec, linkDropsPerSec, stats } =
    useEthercatFramesLostHistory();
  const syncHook = useGraphSync("ethercat-frames-lost");
  const frameSkipSeries = useMemo(
    () => [
      {
        newData: linkDropsPerSec,
        title: "Link Drops",
        color: "#ef4444",
        headerValue: linkDropsTotal,
      },
      {
        newData: framesLostPerSec,
        title: "Frame Losses",
        color: "#f59e0b",
        headerValue: frameLossesTotal,
      },
      {
        newData: maxConsecutivePerSec,
        title: "Max Consecutive",
        color: "#3b82f6",
        headerValue: stats.peakConsecutive,
      },
    ],
    [
      linkDropsPerSec,
      linkDropsTotal,
      framesLostPerSec,
      frameLossesTotal,
      maxConsecutivePerSec,
      stats.peakConsecutive,
    ],
  );

  return (
    <div className="flex flex-col gap-3">
      <SectionTitle title="Link Drops & Frame Losses Over Time" />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div
          className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3"
          title="Physical Ethernet link-drop episodes detected via NIC carrier=0"
        >
          <div className="text-xs font-medium text-neutral-500">Link Drops</div>
          <div
            className={`mt-1 font-mono text-lg font-semibold ${
              linkDropsTotal > 0 || carrierDown
                ? "text-red-600"
                : "text-neutral-900"
            }`}
          >
            {linkDropsTotal}
          </div>
          {carrierDown && (
            <div className="text-xs font-medium text-red-600">Link Down</div>
          )}
        </div>
        <div
          className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3"
          title="Lost frames while Ethernet link stayed up, including frames recovered by internal 25 ms PDU retries"
        >
          <div className="text-xs font-medium text-neutral-500">
            Frame Losses
          </div>
          <div
            className={`mt-1 font-mono text-lg font-semibold ${
              frameLossesTotal > 0 ? "text-amber-600" : "text-neutral-900"
            }`}
          >
            {frameLossesTotal}
          </div>
          <div className="text-xs text-neutral-500">
            {rescuedRetriesTotal} rescued retries
          </div>
        </div>
        <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3">
          <div className="text-xs font-medium text-neutral-500">Peak Rate</div>
          <div className="mt-1 font-mono text-lg font-semibold text-neutral-900">
            {stats.peakPerSec} / s
          </div>
        </div>
        <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3">
          <div className="text-xs font-medium text-neutral-500">
            Peak Consecutive
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-neutral-900">
            {stats.peakConsecutive}
          </div>
        </div>
        <div
          className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3"
          title="Seconds where max consecutive skips stayed at 1 (typical for isolated scheduler jitter)"
        >
          <div className="text-xs font-medium text-neutral-500">
            Single-Frame Glitches
          </div>
          <div
            className={`mt-1 font-mono text-lg font-semibold ${
              stats.singleFrameGlitchSeconds > 0
                ? "text-amber-600"
                : "text-neutral-900"
            }`}
          >
            {stats.singleFrameGlitchSeconds} s
          </div>
        </div>
        <div
          className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3"
          title="Seconds with 2 or more consecutive frames lost"
        >
          <div className="text-xs font-medium text-neutral-500">
            Multi-Frame Bursts
          </div>
          <div
            className={`mt-1 font-mono text-lg font-semibold ${
              stats.burstSeconds > 0 ? "text-red-600" : "text-neutral-900"
            }`}
          >
            {stats.burstSeconds} s
          </div>
        </div>
      </div>

      <BigGraph
        syncHook={syncHook}
        graphId="ethercat-frames-lost"
        className="h-[320px]"
        newData={frameSkipSeries}
        renderValue={renderIntegerValue}
        config={FRAME_SKIPS_GRAPH_CONFIG}
      />

      <GraphControlPanel syncHook={syncHook} />
    </div>
  );
}

export function createColumns(
  isPreop: boolean,
): ColumnDef<
  NonNullable<EthercatDevicesEventData["Done"]>["devices"][number]
>[] {
  return [
    {
      accessorKey: "subdevice_index",
      header: "Index",
      cell: (row) => (
        <Value
          value={
            row.row.original.device_identification
              .device_hardware_identification.Ethercat?.subdevice_index
          }
        />
      ),
    },
    {
      accessorKey: "configured_address",
      header: "Adress",
      cell: (row) => <Hex value={row.row.original.configured_address} />,
    },
    {
      accessorKey: "name",
      header: "Device Name",
      cell: (row) => <div>{row.row.original.name}</div>,
    },
    {
      accessorKey: "vendor_id",
      header: "Vendor",
      cell: (row) => <EthercatVendorId value={row.row.original.vendor_id} />,
    },
    {
      accessorKey: "product_id",
      header: "Product ID",
      cell: (row) => <Hex value={row.row.original.product_id} />,
    },
    {
      accessorKey: "revision",
      header: "Revision",
      cell: (row) => <Hex value={row.row.original.revision} />,
    },
    {
      accessorKey: "qitech_machine",
      header: "Assigned Machine",
      cell: (row) => {
        if (!isDeviceAssigned(row.row.original)) return "—";
        const machine_identification =
          row.row.original.device_identification.device_machine_identification
            ?.machine_identification_unique.machine_identification;
        if (!machine_identification) return "—";
        const machinePreset = getMachineProperties(machine_identification);
        if (!machinePreset) return "UNKNOWN " + machine_identification.machine;
        return machinePreset.name + " " + machinePreset.version;
      },
    },
    {
      accessorKey: "qitech_serial",
      header: "Assigned Serial",
      cell: (row) => {
        if (!isDeviceAssigned(row.row.original)) return "—";
        const serial =
          row.row.original.device_identification.device_machine_identification
            ?.machine_identification_unique.serial;
        if (!serial) return "—";
        return <Value value={serial} />;
      },
    },
    {
      accessorKey: "qitech_role",
      header: "Assigned Device Role",
      cell: (row) => {
        if (!isDeviceAssigned(row.row.original)) return "—";
        const device_machine_identification =
          row.row.original.device_identification.device_machine_identification;
        const machine_identification =
          device_machine_identification?.machine_identification_unique
            .machine_identification;
        if (!machine_identification) return "—";
        const machinePreset = getMachineProperties(machine_identification);
        const deviceRole = machinePreset?.device_roles.find(
          (device_role) =>
            device_role.role === device_machine_identification.role,
        );
        if (!deviceRole) {
          return "UNKNOWN " + device_machine_identification.role;
        }
        return <DeviceRoleComponent device_role={deviceRole} />;
      },
    },
    {
      accessorKey: "eeprom",
      header: "Edit Assignment",
      cell: (row) => (
        <DeviceEepromDialog device={row.row.original} disabled={!isPreop} />
      ),
    },
  ];
}

export function EthercatPage() {
  const {
    ethercatDevices,
    ethercatState,
    ethercatFramesLost,
    ethercatInterfaceDiscovery,
    isIntentionalPreop,
  } = useMainNamespace();
  const backendConnected = useBackendConnected();
  const etherCatState = ethercatState?.data?.State;
  const data = useMemo(() => {
    return ethercatDevices?.data?.Done?.devices || [];
  }, [ethercatDevices]);

  const columns = useMemo(
    () => createColumns(etherCatState === "preop"),
    [etherCatState === "preop"],
  );

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const hasFramesLostReport = ethercatFramesLost !== null;
  const frameLossesTotal = ethercatFramesLost?.data.frame_losses_total ?? 0;
  const rescuedRetriesTotal =
    ethercatFramesLost?.data.rescued_retries_total ?? 0;
  const linkDropsTotal = ethercatFramesLost?.data.link_drops_total ?? 0;
  const carrierDown = ethercatFramesLost?.data.carrier_down ?? false;
  const allSubdevicesOperational =
    ethercatFramesLost?.data.all_subdevices_operational ?? false;

  return (
    <Page className="pb-24">
      <SectionTitle title="Interface" right={<EthercatEnabledToggle />}>
        <RefreshIndicator ts={ethercatFramesLost?.ts} />
      </SectionTitle>
      <Table className="w-fit">
        <TableBody>
          <TableRow>
            <TableHead>Ethernet Interface</TableHead>
            <TableCell>
              {!backendConnected ? (
                <span>Reconnecting…</span>
              ) : ethercatInterfaceDiscovery?.data.Discovering ? (
                <span>Discovering...</span>
              ) : ethercatInterfaceDiscovery?.data.Done ? (
                <Value value={ethercatInterfaceDiscovery.data.Done} />
              ) : (
                <span>Not Discovering</span>
              )}
            </TableCell>
          </TableRow>
          <TableRow>
            <TableHead>State</TableHead>
            <TableCell>
              <div className="flex w-fit items-center gap-1.5 rounded-full bg-neutral-100 p-0.5 px-3">
                <div
                  className={`h-2.5 w-2.5 rounded-full ${
                    !backendConnected || etherCatState === "lost"
                      ? "bg-red-500"
                      : etherCatState === "preop"
                        ? "bg-yellow-400"
                        : etherCatState === "op"
                          ? allSubdevicesOperational
                            ? "bg-green-400"
                            : hasFramesLostReport
                              ? "bg-amber-500"
                              : "bg-neutral-400"
                          : "bg-neutral-400"
                  }`}
                />
                <span className="text-xs text-neutral-500">
                  {!backendConnected
                    ? "disconnected"
                    : etherCatState === "op" &&
                        hasFramesLostReport &&
                        !allSubdevicesOperational
                      ? "op (subdevice recovering)"
                      : (etherCatState ??
                        (ethercatInterfaceDiscovery?.data.Discovering
                          ? "discovering"
                          : "initializing"))}
                </span>
              </div>
            </TableCell>
          </TableRow>
          <TableRow>
            <TableHead>Link Drops</TableHead>
            <TableCell
              className={
                linkDropsTotal > 0 || carrierDown
                  ? "font-bold text-red-600"
                  : undefined
              }
            >
              <div className="flex items-center gap-2">
                <Value value={linkDropsTotal} />
                {carrierDown && (
                  <span className="inline-flex items-center rounded-md border border-red-300 bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600">
                    Link Down
                  </span>
                )}
              </div>
            </TableCell>
          </TableRow>
          <TableRow>
            <TableHead>Frame Losses</TableHead>
            <TableCell
              className={
                frameLossesTotal > 0 ? "font-bold text-amber-600" : undefined
              }
            >
              <div className="flex items-center gap-2">
                <Value value={frameLossesTotal} />
                {rescuedRetriesTotal > 0 && (
                  <span className="text-xs font-normal text-neutral-500">
                    ({rescuedRetriesTotal} rescued)
                  </span>
                )}
              </div>
            </TableCell>
          </TableRow>
          <TableRow>
            <TableHead>Last Consecutive Frames Lost</TableHead>
            <TableCell>
              <Value value={ethercatFramesLost?.data.last_consecutive} />
            </TableCell>
          </TableRow>
          <TableRow>
            <TableHead>Last Fail</TableHead>
            <TableCell>
              {ethercatFramesLost?.data.last_failed_at != null
                ? new Date(
                    ethercatFramesLost.data.last_failed_at,
                  ).toLocaleString()
                : "Never"}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>

      <EthercatFrameSkipsSection
        frameLossesTotal={frameLossesTotal}
        rescuedRetriesTotal={rescuedRetriesTotal}
        linkDropsTotal={linkDropsTotal}
        carrierDown={carrierDown}
      />

      <SectionTitle title="SubDevices" />
      <p>
        Machine, Machine Serial Number, Role are QiTech specific values that are
        written to the EEPROM to identify machines as a unit.
      </p>
      {isIntentionalPreop && etherCatState === "preop" && (
        <span
          style={{
            color: "#542603",
            backgroundColor: "#dea31b",
            padding: "2px 6px",
            borderRadius: "4px",
            fontWeight: "bold",
            display: "inline-block",
            width:
              "max-content" /* Forces the width to match the text exactly */,
            marginLeft: "4px",
          }}
        >
          NOTE: YOU ARE CURRENTLY IN PREOP, MACHINES WILL NOT SHOW UP/WORK! GO
          TO TROUBLESHOOT AND PRESS RESTART BACKEND
        </span>
      )}
      <MyTable
        table={table}
        key={`${data.toString()}-${etherCatState === "preop"}`}
      />
    </Page>
  );
}
