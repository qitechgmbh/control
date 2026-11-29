import { create, StoreApi, useStore } from "zustand";
import {
  createTimeSeries,
  TimeSeries,
  TimeSeriesWithInsert,
} from "@/lib/timeseries";

export const ETHERCAT_FRAMES_LOST_FLUSH_INTERVAL_MS = 1000;

export interface EthercatFramesLostEventPayload {
  total: number;
  last_consecutive: number;
  last_failed_at: number | null;
}

export interface EthercatFramesLostStats {
  peakPerSec: number;
  peakConsecutive: number;
  singleFrameGlitchSeconds: number;
  burstSeconds: number;
}

export interface EthercatFramesLostSnapshot {
  framesLostPerSec: TimeSeries;
  maxConsecutivePerSec: TimeSeries;
  stats: EthercatFramesLostStats;
}

const EMPTY_STATS: EthercatFramesLostStats = {
  peakPerSec: 0,
  peakConsecutive: 0,
  singleFrameGlitchSeconds: 0,
  burstSeconds: 0,
};

function createTrackedTimeSeries(): TimeSeriesWithInsert {
  return createTimeSeries({
    sampleIntervalShort: 20,
    // Must stay below the 1000ms flush interval so timer jitter cannot drop a bucket.
    sampleIntervalLong: 900,
    retentionDurationShort: 5_000,
    retentionDurationLong: 60 * 60 * 1000,
  });
}

export class EthercatFramesLostTracker {
  private framesLostSeries!: TimeSeries;
  private maxConsecutiveSeries!: TimeSeries;
  private insertFramesLost!: TimeSeriesWithInsert["insert"];
  private insertMaxConsecutive!: TimeSeriesWithInsert["insert"];

  private lastTotal: number | null = null;
  private bucketFramesLost = 0;
  private bucketMaxConsecutive = 0;
  private stats: EthercatFramesLostStats = { ...EMPTY_STATS };

  constructor(initialTimestamp: number = Date.now()) {
    this.initSeries(initialTimestamp);
  }

  private initSeries(initialTimestamp: number): void {
    const framesLost = createTrackedTimeSeries();
    const maxConsecutive = createTrackedTimeSeries();

    this.insertFramesLost = framesLost.insert;
    this.insertMaxConsecutive = maxConsecutive.insert;

    const t0 = initialTimestamp - ETHERCAT_FRAMES_LOST_FLUSH_INTERVAL_MS;
    const t1 = initialTimestamp;

    let flSeries = this.insertFramesLost(framesLost.initialTimeSeries, {
      value: 0,
      timestamp: t0,
    });
    flSeries = this.insertFramesLost(flSeries, {
      value: 0,
      timestamp: t1,
    });

    let mcSeries = this.insertMaxConsecutive(maxConsecutive.initialTimeSeries, {
      value: 0,
      timestamp: t0,
    });
    mcSeries = this.insertMaxConsecutive(mcSeries, {
      value: 0,
      timestamp: t1,
    });

    this.framesLostSeries = flSeries;
    this.maxConsecutiveSeries = mcSeries;
    this.lastTotal = null;
    this.bucketFramesLost = 0;
    this.bucketMaxConsecutive = 0;
    this.stats = { ...EMPTY_STATS };
  }

  recordEvent(data: EthercatFramesLostEventPayload): void {
    if (this.lastTotal === null) {
      this.lastTotal = data.total;
      return;
    }

    if (data.total < this.lastTotal) {
      this.lastTotal = data.total;
      if (data.total > 0) {
        this.bucketFramesLost += data.total;
        this.bucketMaxConsecutive = Math.max(
          this.bucketMaxConsecutive,
          data.last_consecutive,
        );
      }
      return;
    }

    const delta = data.total - this.lastTotal;
    if (delta === 0) {
      return;
    }

    this.lastTotal = data.total;
    this.bucketFramesLost += delta;
    this.bucketMaxConsecutive = Math.max(
      this.bucketMaxConsecutive,
      data.last_consecutive,
    );
  }

  flush(timestamp: number = Date.now()): EthercatFramesLostSnapshot {
    const framesLost = this.bucketFramesLost;
    const maxConsecutive = framesLost > 0 ? this.bucketMaxConsecutive : 0;

    this.framesLostSeries = this.insertFramesLost(this.framesLostSeries, {
      value: framesLost,
      timestamp,
    });
    this.maxConsecutiveSeries = this.insertMaxConsecutive(
      this.maxConsecutiveSeries,
      {
        value: maxConsecutive,
        timestamp,
      },
    );

    if (framesLost > 0) {
      this.stats = {
        peakPerSec: Math.max(this.stats.peakPerSec, framesLost),
        peakConsecutive: Math.max(this.stats.peakConsecutive, maxConsecutive),
        singleFrameGlitchSeconds:
          this.stats.singleFrameGlitchSeconds + (maxConsecutive === 1 ? 1 : 0),
        burstSeconds: this.stats.burstSeconds + (maxConsecutive > 1 ? 1 : 0),
      };
    }

    this.bucketFramesLost = 0;
    this.bucketMaxConsecutive = 0;

    return this.getSnapshot();
  }

  getSnapshot(): EthercatFramesLostSnapshot {
    return {
      framesLostPerSec: this.framesLostSeries,
      maxConsecutivePerSec: this.maxConsecutiveSeries,
      stats: this.stats,
    };
  }
}

const framesLostTracker = new EthercatFramesLostTracker();

export const ethercatFramesLostHistoryStore: StoreApi<EthercatFramesLostSnapshot> =
  create<EthercatFramesLostSnapshot>()(() => framesLostTracker.getSnapshot());

export function useEthercatFramesLostHistory(): EthercatFramesLostSnapshot {
  return useStore(ethercatFramesLostHistoryStore);
}

let framesLostTickerId: ReturnType<typeof setInterval> | null = null;

function ensureFramesLostTickerStarted(): void {
  if (framesLostTickerId !== null) {
    return;
  }

  framesLostTickerId = setInterval(() => {
    ethercatFramesLostHistoryStore.setState(
      framesLostTracker.flush(Date.now()),
    );
  }, ETHERCAT_FRAMES_LOST_FLUSH_INTERVAL_MS);
}

export function recordEthercatFramesLostEvent(
  data: EthercatFramesLostEventPayload,
): void {
  framesLostTracker.recordEvent(data);
  ensureFramesLostTickerStarted();
}
