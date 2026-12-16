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
  frame_losses_total?: number;
  rescued_retries_total?: number;
  link_drops_total?: number;
  carrier_down?: boolean;
  all_subdevices_operational?: boolean;
}

export interface EthercatFramesLostStats {
  peakPerSec: number;
  peakConsecutive: number;
  singleFrameGlitchSeconds: number;
  burstSeconds: number;
  linkDropsTotal: number;
  linkDropSeconds: number;
  rescuedRetriesTotal: number;
}

export interface EthercatFramesLostSnapshot {
  framesLostPerSec: TimeSeries;
  maxConsecutivePerSec: TimeSeries;
  linkDropsPerSec: TimeSeries;
  stats: EthercatFramesLostStats;
}

const EMPTY_STATS: EthercatFramesLostStats = {
  peakPerSec: 0,
  peakConsecutive: 0,
  singleFrameGlitchSeconds: 0,
  burstSeconds: 0,
  linkDropsTotal: 0,
  linkDropSeconds: 0,
  rescuedRetriesTotal: 0,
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
  private linkDropsSeries!: TimeSeries;
  private insertFramesLost!: TimeSeriesWithInsert["insert"];
  private insertMaxConsecutive!: TimeSeriesWithInsert["insert"];
  private insertLinkDrops!: TimeSeriesWithInsert["insert"];

  private lastHardTotal: number | null = null;
  private lastFrameLossesTotal: number | null = null;
  private lastLinkDropsTotal: number | null = null;
  private bucketFramesLost = 0;
  private bucketMaxConsecutive = 0;
  private bucketLinkDrops = 0;
  private stats: EthercatFramesLostStats = { ...EMPTY_STATS };

  constructor(initialTimestamp: number = Date.now()) {
    this.initSeries(initialTimestamp);
  }

  private initSeries(initialTimestamp: number): void {
    const framesLost = createTrackedTimeSeries();
    const maxConsecutive = createTrackedTimeSeries();
    const linkDrops = createTrackedTimeSeries();

    this.insertFramesLost = framesLost.insert;
    this.insertMaxConsecutive = maxConsecutive.insert;
    this.insertLinkDrops = linkDrops.insert;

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

    let ldSeries = this.insertLinkDrops(linkDrops.initialTimeSeries, {
      value: 0,
      timestamp: t0,
    });
    ldSeries = this.insertLinkDrops(ldSeries, {
      value: 0,
      timestamp: t1,
    });

    this.framesLostSeries = flSeries;
    this.maxConsecutiveSeries = mcSeries;
    this.linkDropsSeries = ldSeries;
    this.lastHardTotal = null;
    this.lastFrameLossesTotal = null;
    this.lastLinkDropsTotal = null;
    this.bucketFramesLost = 0;
    this.bucketMaxConsecutive = 0;
    this.bucketLinkDrops = 0;
    this.stats = { ...EMPTY_STATS };
  }

  recordEvent(data: EthercatFramesLostEventPayload): void {
    const frameLossesTotal = data.frame_losses_total ?? data.total;
    const linkDropsTotal = data.link_drops_total ?? 0;
    const rescuedRetriesTotal = data.rescued_retries_total ?? 0;

    this.stats = {
      ...this.stats,
      linkDropsTotal,
      rescuedRetriesTotal,
    };

    if (
      this.lastHardTotal === null ||
      this.lastFrameLossesTotal === null ||
      this.lastLinkDropsTotal === null
    ) {
      this.lastHardTotal = data.total;
      this.lastFrameLossesTotal = frameLossesTotal;
      this.lastLinkDropsTotal = linkDropsTotal;
      return;
    }

    const hardFailuresIncreased =
      data.total < this.lastHardTotal
        ? data.total > 0
        : data.total > this.lastHardTotal;
    this.lastHardTotal = data.total;

    if (frameLossesTotal < this.lastFrameLossesTotal) {
      this.lastFrameLossesTotal = frameLossesTotal;
      if (frameLossesTotal > 0) {
        this.bucketFramesLost += frameLossesTotal;
        if (hardFailuresIncreased) {
          this.bucketMaxConsecutive = Math.max(
            this.bucketMaxConsecutive,
            data.last_consecutive,
          );
        }
      }
    } else {
      const frameDelta = frameLossesTotal - this.lastFrameLossesTotal;
      if (frameDelta > 0) {
        this.lastFrameLossesTotal = frameLossesTotal;
        this.bucketFramesLost += frameDelta;
        if (hardFailuresIncreased) {
          this.bucketMaxConsecutive = Math.max(
            this.bucketMaxConsecutive,
            data.last_consecutive,
          );
        }
      }
    }

    if (linkDropsTotal < this.lastLinkDropsTotal) {
      this.lastLinkDropsTotal = linkDropsTotal;
      if (linkDropsTotal > 0) {
        this.bucketLinkDrops += linkDropsTotal;
      }
    } else {
      const linkDelta = linkDropsTotal - this.lastLinkDropsTotal;
      if (linkDelta > 0) {
        this.lastLinkDropsTotal = linkDropsTotal;
        this.bucketLinkDrops += linkDelta;
      }
    }
  }

  flush(timestamp: number = Date.now()): EthercatFramesLostSnapshot {
    const framesLost = this.bucketFramesLost;
    const maxConsecutive = framesLost > 0 ? this.bucketMaxConsecutive : 0;
    const linkDrops = this.bucketLinkDrops;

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
    this.linkDropsSeries = this.insertLinkDrops(this.linkDropsSeries, {
      value: linkDrops,
      timestamp,
    });

    if (framesLost > 0 || linkDrops > 0) {
      this.stats = {
        ...this.stats,
        peakPerSec: Math.max(this.stats.peakPerSec, framesLost),
        peakConsecutive: Math.max(this.stats.peakConsecutive, maxConsecutive),
        singleFrameGlitchSeconds:
          this.stats.singleFrameGlitchSeconds + (maxConsecutive === 1 ? 1 : 0),
        burstSeconds: this.stats.burstSeconds + (maxConsecutive > 1 ? 1 : 0),
        linkDropSeconds: this.stats.linkDropSeconds + (linkDrops > 0 ? 1 : 0),
      };
    }

    this.bucketFramesLost = 0;
    this.bucketMaxConsecutive = 0;
    this.bucketLinkDrops = 0;

    return this.getSnapshot();
  }

  getSnapshot(): EthercatFramesLostSnapshot {
    return {
      framesLostPerSec: this.framesLostSeries,
      maxConsecutivePerSec: this.maxConsecutiveSeries,
      linkDropsPerSec: this.linkDropsSeries,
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

export function stopEthercatFramesLostTicker(): void {
  if (framesLostTickerId !== null) {
    clearInterval(framesLostTickerId);
    framesLostTickerId = null;
  }
}

export function recordEthercatFramesLostEvent(
  data: EthercatFramesLostEventPayload,
): void {
  framesLostTracker.recordEvent(data);
  ensureFramesLostTickerStarted();
}
