import {
  BucketSeries,
  fetchHistory,
  HistorySeries,
  niceBucketMs,
  HISTORY_RETENTION_MS,
} from "@/lib/history";
import { MachineIdentificationUnique } from "@/machines/types";
import type { ViewRange } from "../types";

/** Buckets requested per pixel of plot width (one bucket ≈ one pixel: mean + min/max). */
const BUCKETS_PER_PX = 1;
/** Extra range fetched on each side of the view, as a fraction of the view span. */
const PAD_FRACTION = 0.5;
/** Rows reach ClickHouse in batches (inserter period 2.5 s), so live increments overlap this much. */
const DB_LAG_MS = 5_000;
/** Minimum time between two live increments. */
const LIVE_REFRESH_MIN_MS = 1_000;
/** Minimum time between two full (range) loads, so pan/zoom gestures don't flood the backend. */
const FULL_LOAD_MIN_INTERVAL_MS = 120;
/** Back-off after a failed request. */
const ERROR_BACKOFF_MS = 5_000;
/** Bucket widths used to find the first recorded sample: first the hour, then the second. */
const PROBE_COARSE_MS = 3_600_000;
const PROBE_FINE_MS = 1_000;

export type HistoryNames = {
  measurements: string[];
  targets: string[];
};

type Loaded = {
  from: number;
  to: number;
  bucketMs: number;
  measurements: Map<string, BucketSeries>;
  targets: Map<string, HistorySeries>;
};

/**
 * Keeps the ClickHouse history for one graph: the visible range plus padding, downsampled
 * to about one bucket per pixel. Full loads happen when the view leaves the loaded range or
 * the zoom level changes the bucket width; in live mode only the newest buckets are fetched
 * and spliced on. At most one request is in flight.
 */
export class HistoryLoader {
  private loaded: Loaded | null = null;
  private inflight: AbortController | null = null;
  private lastFullLoadAt = 0;
  private lastLiveLoadAt = 0;
  private errorUntil = 0;
  private probe: AbortController | null = null;
  private probeRetryAt = 0;
  private first: number | null = null;

  /** Incremented whenever the loaded data changes. */
  version = 0;
  loading = false;
  error: string | null = null;

  constructor(
    private readonly machine: MachineIdentificationUnique,
    private readonly names: HistoryNames,
    private readonly onChange: () => void,
  ) {}

  dispose() {
    this.inflight?.abort();
    this.inflight = null;
    this.probe?.abort();
    this.probe = null;
  }

  measurement(name: string): BucketSeries | undefined {
    return this.loaded?.measurements.get(name);
  }

  target(name: string): HistorySeries | undefined {
    return this.loaded?.targets.get(name);
  }

  get bucketMs(): number | null {
    return this.loaded?.bucketMs ?? null;
  }

  /**
   * Start of the recorded data within the retention, used to fit "Show All" to it. Looked up
   * once in the database, because the loaded range says nothing about older data. Until the
   * answer is there (then `onChange` runs) it is the start of the loaded data.
   */
  firstRecorded(now: number): number | null {
    if (
      this.first === null &&
      !this.probe &&
      now >= this.probeRetryAt &&
      this.names.measurements.length > 0
    ) {
      void this.probeFirst(now);
    }
    return this.first ?? earliestOf(this.loaded?.measurements.values() ?? []);
  }

  private async probeFirst(now: number) {
    const controller = new AbortController();
    this.probe = controller;
    const find = async (from: number, to: number, bucketMs: number) => {
      const response = await fetchHistory(
        {
          machine: this.machine,
          measurements: this.names.measurements,
          targets: [],
          from,
          to,
          bucketMs,
        },
        controller.signal,
      );
      return earliestOf(Object.values(response.measurements));
    };

    try {
      const oldest = now - HISTORY_RETENTION_MS;
      const coarse = await find(oldest, now, PROBE_COARSE_MS);
      if (coarse !== null) {
        const hour = Math.floor(coarse / PROBE_COARSE_MS) * PROBE_COARSE_MS;
        const fine = await find(
          Math.max(oldest, hour),
          hour + PROBE_COARSE_MS,
          PROBE_FINE_MS,
        );
        if (controller.signal.aborted) return;
        this.first = fine ?? hour;
      }
    } catch {
      // The regular loads report database errors; here only try again later.
    } finally {
      if (this.probe === controller) {
        this.probe = null;
        // Nothing recorded yet or an error.
        this.probeRetryAt = Date.now() + ERROR_BACKOFF_MS;
        if (this.first !== null) this.onChange();
      }
    }
  }

  /**
   * Called every frame (cheap when nothing needs loading). Returns the delay in ms after
   * which a load that is due but held back (throttle, error back-off) can run, else null.
   * A request in flight calls `onChange` when done, so it needs no retry.
   */
  ensure(
    view: ViewRange,
    live: boolean,
    widthPx: number,
    now: number,
  ): number | null {
    if (this.inflight) return null;
    if (this.names.measurements.length + this.names.targets.length === 0) {
      return null;
    }

    const span = Math.max(1, view.max - view.min);
    const bucketMs = niceBucketMs(
      span,
      Math.max(100, widthPx * BUCKETS_PER_PX),
    );
    const loaded = this.loaded;
    const oldest = now - HISTORY_RETENTION_MS;

    // Loads never start before `oldest`, and `oldest` moves forward with `now`. Compare against
    // the clamped start, or a view parked at the retention edge would reload on every frame.
    const needsFull =
      !loaded ||
      loaded.bucketMs !== bucketMs ||
      Math.max(view.min, oldest) < loaded.from ||
      (!live && view.max > loaded.to && loaded.to < now - DB_LAG_MS);

    if (needsFull) {
      if (now < this.errorUntil) return this.errorUntil - now;
      const wait = this.lastFullLoadAt + FULL_LOAD_MIN_INTERVAL_MS - now;
      if (wait > 0) return wait;
      const from = Math.max(oldest, view.min - span * PAD_FRACTION);
      const to = live ? now : Math.min(now, view.max + span * PAD_FRACTION);
      this.lastFullLoadAt = now;
      this.lastLiveLoadAt = now;
      void this.load(from, to, bucketMs, "full");
      return null;
    }

    if (
      live &&
      now >= this.errorUntil &&
      now - this.lastLiveLoadAt >= Math.max(LIVE_REFRESH_MIN_MS, bucketMs)
    ) {
      this.lastLiveLoadAt = now;
      const from = Math.floor((loaded.to - DB_LAG_MS) / bucketMs) * bucketMs;
      void this.load(
        Math.max(from, loaded.from),
        now,
        bucketMs,
        "append",
        view.min - span * PAD_FRACTION,
      );
    }
    return null;
  }

  private async load(
    from: number,
    to: number,
    bucketMs: number,
    mode: "full" | "append",
    trimBefore?: number,
  ) {
    const controller = new AbortController();
    this.inflight = controller;
    this.loading = mode === "full";
    if (mode === "full") this.onChange();

    try {
      const response = await fetchHistory(
        {
          machine: this.machine,
          measurements: this.names.measurements,
          targets: this.names.targets,
          from,
          to,
          bucketMs,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;

      const toMap = <S extends HistorySeries>(rec: Record<string, S>) =>
        new Map(Object.entries(rec ?? {}));

      if (mode === "full" || !this.loaded) {
        this.loaded = {
          from,
          to,
          bucketMs: response.bucket_ms,
          measurements: toMap(response.measurements),
          targets: toMap(response.targets),
        };
      } else {
        const loaded = this.loaded;
        for (const [name, fresh] of Object.entries(response.measurements)) {
          const merged = spliceFrom(loaded.measurements.get(name), fresh, from);
          loaded.measurements.set(
            name,
            trimBefore !== undefined ? trimFront(merged, trimBefore) : merged,
          );
        }
        for (const [name, fresh] of Object.entries(response.targets)) {
          loaded.targets.set(
            name,
            mergeSteps(loaded.targets.get(name), fresh, from),
          );
        }
        loaded.to = to;
        if (trimBefore !== undefined) {
          loaded.from = Math.max(loaded.from, trimBefore);
        }
      }

      this.error = null;
      this.version++;
    } catch (e) {
      if (controller.signal.aborted) return;
      this.error = e instanceof Error ? e.message : String(e);
      this.errorUntil = Date.now() + ERROR_BACKOFF_MS;
    } finally {
      if (this.inflight === controller) {
        this.inflight = null;
        this.loading = false;
        this.onChange();
      }
    }
  }
}

function earliestOf(series: Iterable<HistorySeries>): number | null {
  let earliest: number | null = null;
  for (const { t } of series) {
    if (t.length && (earliest === null || t[0] < earliest)) earliest = t[0];
  }
  return earliest;
}

/** Replace everything at or after `from` in `old` with `fresh` (all columns). */
function spliceFrom<S extends HistorySeries>(
  old: S | undefined,
  fresh: S,
  from: number,
): S {
  if (!old || old.t.length === 0) return fresh;
  const cut = lowerBound(old.t, from);
  const columns = old as unknown as Record<string, number[]>;
  const out: Record<string, number[]> = {};
  for (const [key, column] of Object.entries(fresh)) {
    out[key] = (columns[key] ?? []).slice(0, cut).concat(column);
  }
  return out as unknown as S;
}

/** Steps: the fresh response starts with the value in effect at `from`, so splice the same way. */
function mergeSteps(
  old: HistorySeries | undefined,
  fresh: HistorySeries,
  from: number,
): HistorySeries {
  const merged = spliceFrom(old, fresh, from);
  // Drop consecutive duplicates introduced by the "value at from" point.
  const t: number[] = [];
  const v: number[] = [];
  for (let i = 0; i < merged.t.length; i++) {
    if (v.length && v[v.length - 1] === merged.v[i]) continue;
    t.push(merged.t[i]);
    v.push(merged.v[i]);
  }
  return { t, v };
}

function trimFront<S extends HistorySeries>(series: S, before: number): S {
  const cut = lowerBound(series.t, before);
  if (cut === 0) return series;
  const out: Record<string, number[]> = {};
  for (const [key, column] of Object.entries(series)) {
    out[key] = (column as number[]).slice(cut);
  }
  return out as unknown as S;
}

/** First index with `arr[i] >= value` (arr sorted ascending). */
function lowerBound(arr: ArrayLike<number>, value: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
