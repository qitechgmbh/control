import { describe, expect, it, vi } from "vitest";
import { EthercatFramesLostTracker } from "@/client/ethercatFramesLostHistory";
import { extractDataFromSeries } from "@/lib/timeseries";

describe("EthercatFramesLostTracker", () => {
  it("seeds two aligned zero points on initialization", () => {
    const t0 = 1_700_000_000_000;
    const tracker = new EthercatFramesLostTracker(t0);
    const snapshot = tracker.getSnapshot();

    const [flTs, flVals] = extractDataFromSeries(
      snapshot.framesLostPerSec.long,
    );
    const [mcTs, mcVals] = extractDataFromSeries(
      snapshot.maxConsecutivePerSec.long,
    );

    expect(flTs).toEqual([t0 - 1000, t0]);
    expect(flVals).toEqual([0, 0]);
    expect(mcTs).toEqual(flTs);
    expect(mcVals).toEqual([0, 0]);
    expect(snapshot.stats).toEqual({
      peakPerSec: 0,
      peakConsecutive: 0,
      singleFrameGlitchSeconds: 0,
      burstSeconds: 0,
    });
  });

  it("sets baseline on first event without inventing a fake spike", () => {
    const t0 = 1_700_000_000_000;
    const tracker = new EthercatFramesLostTracker(t0);

    tracker.recordEvent({
      total: 42,
      last_consecutive: 7,
      last_failed_at: t0 - 5000,
    });

    const snapshot = tracker.flush(t0 + 1000);
    const [, flVals] = extractDataFromSeries(snapshot.framesLostPerSec.long);
    const [, mcVals] = extractDataFromSeries(
      snapshot.maxConsecutivePerSec.long,
    );

    expect(flVals).toEqual([0, 0, 0]);
    expect(mcVals).toEqual([0, 0, 0]);
    expect(snapshot.stats).toEqual({
      peakPerSec: 0,
      peakConsecutive: 0,
      singleFrameGlitchSeconds: 0,
      burstSeconds: 0,
    });
  });

  it("accumulates multiple events in the same 1s bucket without dropping spikes", () => {
    const t0 = 1_700_000_000_000;
    const tracker = new EthercatFramesLostTracker(t0);

    tracker.recordEvent({
      total: 0,
      last_consecutive: 0,
      last_failed_at: null,
    });
    tracker.recordEvent({
      total: 2,
      last_consecutive: 2,
      last_failed_at: t0 + 100,
    });
    tracker.recordEvent({
      total: 7,
      last_consecutive: 5,
      last_failed_at: t0 + 400,
    });
    tracker.recordEvent({
      total: 10,
      last_consecutive: 3,
      last_failed_at: t0 + 700,
    });

    const snapshot = tracker.flush(t0 + 1000);
    const [, flVals] = extractDataFromSeries(snapshot.framesLostPerSec.long);
    const [, mcVals] = extractDataFromSeries(
      snapshot.maxConsecutivePerSec.long,
    );

    expect(flVals.at(-1)).toBe(10);
    expect(mcVals.at(-1)).toBe(5);
    expect(snapshot.stats).toEqual({
      peakPerSec: 10,
      peakConsecutive: 5,
      singleFrameGlitchSeconds: 0,
      burstSeconds: 1,
    });
  });

  it("distinguishes isolated single-frame glitches from consecutive bursts", () => {
    const t0 = 1_700_000_000_000;
    const tracker = new EthercatFramesLostTracker(t0);

    tracker.recordEvent({
      total: 0,
      last_consecutive: 0,
      last_failed_at: null,
    });

    tracker.recordEvent({
      total: 1,
      last_consecutive: 1,
      last_failed_at: t0 + 500,
    });
    tracker.flush(t0 + 1000);

    tracker.flush(t0 + 2000);

    tracker.recordEvent({
      total: 2,
      last_consecutive: 1,
      last_failed_at: t0 + 2100,
    });
    tracker.recordEvent({
      total: 3,
      last_consecutive: 1,
      last_failed_at: t0 + 2700,
    });
    tracker.flush(t0 + 3000);

    tracker.recordEvent({
      total: 7,
      last_consecutive: 4,
      last_failed_at: t0 + 3500,
    });
    const snapshot = tracker.flush(t0 + 4000);

    const [, flVals] = extractDataFromSeries(snapshot.framesLostPerSec.long);
    const [, mcVals] = extractDataFromSeries(
      snapshot.maxConsecutivePerSec.long,
    );

    expect(flVals).toEqual([0, 0, 1, 0, 2, 4]);
    expect(mcVals).toEqual([0, 0, 1, 0, 1, 4]);
    expect(snapshot.stats).toEqual({
      peakPerSec: 4,
      peakConsecutive: 4,
      singleFrameGlitchSeconds: 2,
      burstSeconds: 1,
    });
  });

  it("ignores duplicate events with unchanged total and recovers to 0", () => {
    const t0 = 1_700_000_000_000;
    const tracker = new EthercatFramesLostTracker(t0);

    tracker.recordEvent({ total: 5, last_consecutive: 2, last_failed_at: t0 });
    tracker.recordEvent({
      total: 8,
      last_consecutive: 3,
      last_failed_at: t0 + 200,
    });
    tracker.recordEvent({
      total: 8,
      last_consecutive: 3,
      last_failed_at: t0 + 300,
    });
    tracker.flush(t0 + 1000);

    const recovered = tracker.flush(t0 + 2000);
    const [, flVals] = extractDataFromSeries(recovered.framesLostPerSec.long);
    const [, mcVals] = extractDataFromSeries(
      recovered.maxConsecutivePerSec.long,
    );

    expect(flVals).toEqual([0, 0, 3, 0]);
    expect(mcVals).toEqual([0, 0, 3, 0]);
  });

  it("handles runtime restart when cumulative total drops", () => {
    const t0 = 1_700_000_000_000;
    const tracker = new EthercatFramesLostTracker(t0);

    tracker.recordEvent({
      total: 100,
      last_consecutive: 5,
      last_failed_at: t0,
    });
    tracker.flush(t0 + 1000);

    tracker.recordEvent({
      total: 2,
      last_consecutive: 2,
      last_failed_at: t0 + 1500,
    });
    const snapshot = tracker.flush(t0 + 2000);

    const [, flVals] = extractDataFromSeries(snapshot.framesLostPerSec.long);
    const [, mcVals] = extractDataFromSeries(
      snapshot.maxConsecutivePerSec.long,
    );

    expect(flVals.at(-1)).toBe(2);
    expect(mcVals.at(-1)).toBe(2);
  });

  it("keeps series aligned even under slight timer jitter (950ms)", () => {
    const t0 = 1_700_000_000_000;
    const tracker = new EthercatFramesLostTracker(t0);
    tracker.recordEvent({
      total: 0,
      last_consecutive: 0,
      last_failed_at: null,
    });

    tracker.recordEvent({
      total: 3,
      last_consecutive: 3,
      last_failed_at: t0 + 500,
    });
    tracker.flush(t0 + 950);
    const snapshot = tracker.flush(t0 + 1900);

    const [flTs, flVals] = extractDataFromSeries(
      snapshot.framesLostPerSec.long,
    );
    const [mcTs, mcVals] = extractDataFromSeries(
      snapshot.maxConsecutivePerSec.long,
    );

    expect(flTs).toEqual(mcTs);
    expect(flVals).toEqual([0, 0, 3, 0]);
    expect(mcVals).toEqual([0, 0, 3, 0]);
  });

  it("starts the 1Hz ticker on first event and flushes into ethercatFramesLostHistoryStore", async () => {
    vi.useFakeTimers();
    try {
      const base = 1_700_000_000_000;
      vi.setSystemTime(base);
      vi.resetModules();

      const { ethercatFramesLostHistoryStore, recordEthercatFramesLostEvent } =
        await import("@/client/ethercatFramesLostHistory");

      const listener = vi.fn();
      const unsub = ethercatFramesLostHistoryStore.subscribe(listener);

      recordEthercatFramesLostEvent({
        total: 0,
        last_consecutive: 0,
        last_failed_at: null,
      });
      recordEthercatFramesLostEvent({
        total: 4,
        last_consecutive: 4,
        last_failed_at: base + 300,
      });

      vi.advanceTimersByTime(1000);

      expect(listener).toHaveBeenCalledTimes(1);
      expect(ethercatFramesLostHistoryStore.getState().stats).toEqual({
        peakPerSec: 4,
        peakConsecutive: 4,
        singleFrameGlitchSeconds: 0,
        burstSeconds: 1,
      });

      unsub();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
