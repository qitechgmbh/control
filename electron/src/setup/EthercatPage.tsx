import { Page } from "@/components/Page";
import { RefreshIndicator } from "@/components/RefreshIndicator";
import { SectionTitle } from "@/components/SectionTitle";
import { MyTable } from "@/components/Table";
import { EthercatVendorId, Hex, Value } from "@/components/Value";
import {
  ColumnDef,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import React, { useMemo, useState } from "react";
import { DeviceEepromDialog, isDeviceAssigned } from "./DeviceEepromDialog";
import { getMachineProperties } from "@/machines/properties";
import { DeviceRoleComponent } from "@/components/DeviceRole";
import {
  EthercatDevicesEventData,
  mainNamespaceStore,
  useMainNamespace,
} from "@/client/mainNamespace";
import { useBackendConnected } from "@/client/socketioStore";
import { restartBackendIntoPreop } from "@/helpers/troubleshoot_helpers";
import { toast } from "sonner";
import { TouchButton } from "@/components/touch/TouchButton";
import { EthercatEnabledToggle } from "./EthercatEnabledToggle";
import { useEthercatFramesLostHistory } from "@/client/ethercatFramesLostHistory";
import {
  AutoSyncedBigGraph,
  FloatingControlPanel,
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
  title: "EtherCAT Frame Skips",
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

function EthercatFrameSkipsSection() {
  const { framesLostPerSec, maxConsecutivePerSec, stats } =
    useEthercatFramesLostHistory();
  const syncHook = useGraphSync("ethercat-frames-lost");
  const frameSkipSeries = useMemo(
    () => [
      {
        newData: framesLostPerSec,
        title: "Frames Lost / s",
        color: "#ef4444",
      },
      {
        newData: maxConsecutivePerSec,
        title: "Max Consecutive",
        color: "#f59e0b",
      },
    ],
    [framesLostPerSec, maxConsecutivePerSec],
  );

  return (
    <div className="flex flex-col gap-3">
      <SectionTitle title="Frame Skips Over Time" />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-neutral-200 bg-white px-4 py-2.5 shadow-xs">
          <div className="text-xs font-medium text-neutral-500">Peak Rate</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-neutral-900">
            {stats.peakPerSec} / s
          </div>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white px-4 py-2.5 shadow-xs">
          <div className="text-xs font-medium text-neutral-500">
            Peak Consecutive
          </div>
          <div className="mt-0.5 font-mono text-lg font-bold text-neutral-900">
            {stats.peakConsecutive}
          </div>
        </div>
        <div
          className="rounded-xl border border-neutral-200 bg-white px-4 py-2.5 shadow-xs"
          title="Seconds where max consecutive skips stayed at 1 (typical for isolated scheduler jitter / false positives)"
        >
          <div className="text-xs font-medium text-neutral-500">
            Isolated Glitches (1 consec.)
          </div>
          <div className="mt-0.5 font-mono text-lg font-bold text-amber-600">
            {stats.singleFrameGlitchSeconds} s
          </div>
        </div>
        <div
          className="rounded-xl border border-neutral-200 bg-white px-4 py-2.5 shadow-xs"
          title="Seconds with 2 or more consecutive frames lost (sustained drops or link loss)"
        >
          <div className="text-xs font-medium text-neutral-500">
            Consecutive Bursts (&gt;1)
          </div>
          <div
            className={`mt-0.5 font-mono text-lg font-bold ${
              stats.burstSeconds > 0 ? "text-red-600" : "text-neutral-900"
            }`}
          >
            {stats.burstSeconds} s
          </div>
        </div>
      </div>

      <AutoSyncedBigGraph
        syncHook={syncHook}
        graphId="ethercat-frames-lost"
        className="h-[320px]"
        newData={frameSkipSeries}
        renderValue={renderIntegerValue}
        config={FRAME_SKIPS_GRAPH_CONFIG}
      />

      <FloatingControlPanel {...syncHook.controlProps} />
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
    lastEthercatDisconnectError,
  } = useMainNamespace();
  const backendConnected = useBackendConnected();
  const [isRestartPreopLoading, setIsRestartPreopLoading] = useState(false);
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

  const handleRestartBackendIntoPreop = async () => {
    setIsRestartPreopLoading(true);
    try {
      const result = await restartBackendIntoPreop();
      if (result.success) {
        mainNamespaceStore.setState({ isIntentionalPreop: true });
        toast.success("Backend restarted into Preop mode");
      } else {
        toast.error(`Failed to restart into Preop: ${result.error}`);
      }
    } catch (error) {
      toast.error(`Failed to restart into Preop: ${error}`);
    } finally {
      setIsRestartPreopLoading(false);
    }
  };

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
              {ethercatInterfaceDiscovery?.data.Discovering ? (
                <span>Discovering...</span>
              ) : ethercatInterfaceDiscovery?.data.Done ? (
                <Value value={ethercatInterfaceDiscovery?.data.Done} />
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
                          ? "bg-green-400"
                          : "bg-neutral-400"
                  }`}
                />
                <span className="text-xs text-neutral-500">
                  {!backendConnected ? "disconnected" : etherCatState}
                </span>
              </div>
            </TableCell>
          </TableRow>
          <TableRow>
            <TableHead>Total Frames Lost</TableHead>
            <TableCell
              className={
                ethercatFramesLost && ethercatFramesLost.data.total > 0
                  ? "font-bold text-red-600"
                  : undefined
              }
            >
              <Value value={ethercatFramesLost?.data.total} />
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

      {lastEthercatDisconnectError && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold">
              EtherCAT Runtime Stopped
            </span>
            <span className="font-mono text-xs text-red-700">
              {new Date(lastEthercatDisconnectError.ts).toLocaleString()}
            </span>
          </div>
          <p className="mt-1 text-sm text-red-800">
            {lastEthercatDisconnectError.message}
          </p>
        </div>
      )}

      <EthercatFrameSkipsSection />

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
