import type uPlot from "uplot";
import { IconName } from "@/components/Icon";
import { Unit } from "@/control/units";
import { TimeSeries } from "@/lib/timeseries";
import { RefObject } from "react";
import { ExportResultDialogProps } from "@/components/ExportResultDialog";

export type SwitchOrigin = "button" | "gesture";

// Prop-based sync types
export type PropGraphSync = {
  timeWindow: number | "all";
  viewMode: "default" | "all" | "manual";
  isLiveMode: boolean;
  xRange?: { min: number; max: number };
  historicalFreezeTimestamp?: number | null;
  showFromTimestamp?: number | null;
  historicalSwitchOrigin: SwitchOrigin;
  onTimeWindowChange?: (graphId: string, timeWindow: number | "all") => void;
  onViewModeChange?: (
    graphId: string,
    viewMode: "default" | "all" | "manual",
    isLiveMode: boolean,
  ) => void;
  onZoomChange?: (
    graphId: string,
    xRange: { min: number; max: number },
  ) => void;
};

// Configuration types for additional lines
type BaseGraphLine = {
  color: string;
  width?: number;
  dash?: number[];
  show?: boolean;
};

type ThresholdLine = BaseGraphLine & {
  type: "threshold";
  value: number;
  label?: string;
};

type TargetLine = BaseGraphLine & {
  type: "target";
  value: number;
  label?: string;
  targetSeries?: TimeSeries;
};

type UserMarkerLine = BaseGraphLine & {
  type: "user_marker";
  value: number;
  label: string;
  markerTimestamp: number;
};

export type GraphLine = ThresholdLine | TargetLine | UserMarkerLine;

export type GraphConfig = {
  title: string;
  icon?: IconName;
  lines?: GraphLine[];
  timeWindows?: Array<{ value: number | "all"; label: string }>;
  defaultTimeWindow?: number | "all";
  exportFilename?: string;
  showLegend?: boolean;
  colors?: {
    primary?: string;
    grid?: string;
    axis?: string;
    background?: string;
  };
};

// Support for multiple series
export type SeriesData = {
  newData: TimeSeries | null;
  title?: string;
  color?: string;
  lines?: GraphLine[];
  /** Optional value shown in the series header pill when not hovering over a historical point. */
  headerValue?: number;
};

export type DataSeries = SeriesData | SeriesData[];

export type BigGraphProps = {
  newData: DataSeries;
  unit?: Unit;
  renderValue?: (
    value: number,
    seriesIndex?: number,
    seriesTitle?: string,
  ) => string;
  config: GraphConfig;
  graphId: string;
  className?: string;
  syncGraph?: PropGraphSync;
  /** Optional ref to receive the uPlot instance when chart is created (e.g. for marker positioning) */
  uplotRefOut?: React.MutableRefObject<uPlot | null>;
};

export type TimeWindowOption = {
  value: number | "all";
  label: string;
};

export type ControlProps = {
  timeWindow: number | "all";
  isLiveMode: boolean;
  onTimeWindowChange: (timeWindow: number | "all") => void;
  onSwitchToLive: () => void;
  onSwitchToHistorical: (origin: SwitchOrigin) => void;
  onExport?: () => void | Promise<void>;
  exportDialogProps?: ExportResultDialogProps;
  onAddMarker?: () => void;
  onManageMarkers?: () => void;
  timeWindowOptions?: TimeWindowOption[];
  showFromTimestamp?: number | null;
  onShowFromChange?: (timestamp: number | null) => void;
};

export interface LiveModeHandlers {
  getCurrentLiveEndTimestamp: () => number;
  updateLiveData: () => void;
  handleLiveTimeWindow: (timeWindow: number | "all") => void;
  processNewHistoricalData: () => void;
}
export interface HistoricalModeHandlers {
  captureHistoricalFreezeTimestamp: () => number;
  getHistoricalEndTimestamp: () => number;
  handleHistoricalTimeWindow: (timeWindow: number | "all") => void;
  switchToHistoricalMode: (origin?: SwitchOrigin) => void;
  switchToLiveMode: () => void;
}

export interface CreateChartParams {
  containerRef: React.RefObject<HTMLDivElement | null>;
  uplotRef: React.RefObject<uPlot | null>;
  /** Optional ref to expose uPlot instance (e.g. for marker overlay positioning) */
  uplotRefOut?: React.MutableRefObject<uPlot | null>;
  newData: BigGraphProps["newData"];
  config: BigGraphProps["config"];
  colors: {
    primary: string;
    grid: string;
    axis: string;
    background: string;
  };
  renderValue?: (value: number) => string;
  viewMode: "default" | "all" | "manual";
  selectedTimeWindow: number | "all";
  isLiveMode: boolean;
  startTimeRef: React.RefObject<number | null>;
  manualScaleRef: React.RefObject<{
    x: { min: number; max: number };
    y: { min: number; max: number };
  } | null>;
  animationRefs: AnimationRefs;
  handlerRefs: HandlerRefs;
  graphId: string;
  syncGraph?: BigGraphProps["syncGraph"];
  getHistoricalEndTimestamp: () => number;
  updateYAxisScale: (xMin?: number, xMax?: number) => void;
  setViewMode: React.Dispatch<
    React.SetStateAction<"default" | "all" | "manual">
  >;
  setIsLiveMode: React.Dispatch<React.SetStateAction<boolean>>;
  setCursorValue: React.Dispatch<React.SetStateAction<number | null>>;
  setCursorValues: React.Dispatch<React.SetStateAction<(number | null)[]>>;
  visibleSeries: boolean[];
  showFromTimestamp?: number | null;
}

export interface AnimationState {
  isAnimating: boolean;
  startTime: number;
  fromValue: number;
  toValue: number;
  fromTimestamp: number;
  toTimestamp: number;
  targetIndex: number;
}

export interface AnimationRefs {
  animationFrame: React.RefObject<number | null>;
  animationState: React.RefObject<AnimationState>;
  lastRenderedData: React.RefObject<{
    timestamps: number[];
    values: number[];
  }>;
  realPointsCount: React.RefObject<number>;
}

export interface HandlerRefs {
  isUserZoomingRef: RefObject<boolean>;
  isDraggingRef: RefObject<boolean>;
  lastDragXRef: RefObject<number | null>;
  isPinchingRef: RefObject<boolean>;
  lastPinchDistanceRef: RefObject<number | null>;
  pinchCenterRef: RefObject<{ x: number; y: number } | null>;
  touchStartRef: RefObject<{
    x: number;
    y: number;
    time: number;
  } | null>;
  touchDirectionRef: RefObject<"horizontal" | "vertical" | "unknown">;
}
