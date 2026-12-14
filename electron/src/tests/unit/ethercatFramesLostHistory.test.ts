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
    const [ldTs, ldVals] = extractDataFromSeries(snapshot.linkDropsPerSec.long);

    expect(flTs).toEqual([t0 - 1000, t0]);
    expect(flVals).toEqual([0, 0]);
    expect(mcTs).toEqual(flTs);
    expect(mcVals).toEqual([0, 0]);
    expect(ldTs).toEqual(flTs);
    expect(ldVals).toEqual([0, 0]);
    expect(snapshot.stats).toEqual({
      peakPerSec: 0,
      peakConsecutive: 0,
      singleFrameGlitchSeconds: 0,
      burstSeconds: 0,
      linkDropsTotal: 0,
      linkDropSeconds: 0,
      rescuedRetriesTotal: 0,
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
    const [, ldVals] = extractDataFromSeries(snapshot.linkDropsPerSec.long);

    expect(flVals).toEqual([0, 0, 0]);
    expect(mcVals).toEqual([0, 0, 0]);
    expect(ldVals).toEqual([0, 0, 0]);
    expect(snapshot.stats).toEqual({
      peakPerSec: 0,
      peakConsecutive: 0,
      singleFrameGlitchSeconds: 0,
      burstSeconds: 0,
      linkDropsTotal: 0,
      linkDropSeconds: 0,
      rescuedRetriesTotal: 0,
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
      linkDropsTotal: 0,
      linkDropSeconds: 0,
      rescuedRetriesTotal: 0,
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
      linkDropsTotal: 0,
      linkDropSeconds: 0,
      rescuedRetriesTotal: 0,
    });
  });

  it("tracks link drops separately from frame losses including rescued retries", () => {
    const t0 = 1_700_000_000_000;
    const tracker = new EthercatFramesLostTracker(t0);

    tracker.recordEvent({
      total: 0,
      last_consecutive: 0,
      last_failed_at: null,
      frame_losses_total: 0,
      rescued_retries_total: 0,
      link_drops_total: 0,
      carrier_down: false,
      all_subdevices_operational: true,
    });

    // Rescued retry increases frame_losses_total without incrementing total or link_drops_total
    tracker.recordEvent({
      total: 0,
      last_consecutive: 0,
      last_failed_at: t0 + 200,
      frame_losses_total: 2,
      rescued_retries_total: 2,
      link_drops_total: 0,
      carrier_down: false,
      all_subdevices_operational: true,
    });
    tracker.flush(t0 + 1000);

    // Link drop episode increments link_drops_total while leaving frame_losses_total unchanged
    tracker.recordEvent({
      total: 5,
      last_consecutive: 5,
      last_failed_at: t0 + 1500,
      frame_losses_total: 2,
      rescued_retries_total: 2,
      link_drops_total: 1,
      carrier_down: true,
      all_subdevices_operational: false,
    });
    const snapshot = tracker.flush(t0 + 2000);

    const [, flVals] = extractDataFromSeries(snapshot.framesLostPerSec.long);
    const [, ldVals] = extractDataFromSeries(snapshot.linkDropsPerSec.long);

    expect(flVals).toEqual([0, 0, 2, 0]);
    expect(ldVals).toEqual([0, 0, 0, 1]);
    expect(snapshot.stats).toEqual({
      peakPerSec: 2,
      peakConsecutive: 0,
      singleFrameGlitchSeconds: 0,
      burstSeconds: 0,
      linkDropsTotal: 1,
      linkDropSeconds: 1,
      rescuedRetriesTotal: 2,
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
    const [ldTs] = extractDataFromSeries(snapshot.linkDropsPerSec.long);

    expect(flTs).toEqual(mcTs);
    expect(ldTs).toEqual(flTs);
    expect(flVals).toEqual([0, 0, 3, 0]);
    expect(mcVals).toEqual([0, 0, 3, 0]);
  });

  it("does not replay stale last_consecutive into Max Consecutive or burstSeconds on later rescued retries", () => {
    const t0 = 1_700_000_000_000;
    const tracker = new EthercatFramesLostTracker(t0);

    tracker.recordEvent({
      total: 0,
      last_consecutive: 0,
      last_failed_at: null,
      frame_losses_total: 0,
      rescued_retries_total: 0,
      link_drops_total: 0,
    });

    tracker.recordEvent({
      total: 5,
      last_consecutive: 5,
      last_failed_at: t0 + 200,
      frame_losses_total: 5,
      rescued_retries_total: 0,
      link_drops_total: 0,
    });
    const afterBurst = tracker.flush(t0 + 1000);
    expect(afterBurst.stats.burstSeconds).toBe(1);
    expect(afterBurst.stats.peakConsecutive).toBe(5);

    // Rescued retry increases frame_losses_total without increasing hard failure total
    tracker.recordEvent({
      total: 5,
      last_consecutive: 5,
      last_failed_at: t0 + 1500,
      frame_losses_total: 6,
      rescued_retries_total: 1,
      link_drops_total: 0,
    });
    const afterRetry = tracker.flush(t0 + 2000);
    const [, flVals] = extractDataFromSeries(afterRetry.framesLostPerSec.long);
    const [, mcVals] = extractDataFromSeries(
      afterRetry.maxConsecutivePerSec.long,
    );

    expect(flVals.at(-1)).toBe(1);
    expect(mcVals.at(-1)).toBe(0);
    expect(afterRetry.stats.burstSeconds).toBe(1);
    expect(afterRetry.stats.singleFrameGlitchSeconds).toBe(0);
    expect(afterRetry.stats.rescuedRetriesTotal).toBe(1);
  });

  it("does not replay stale last_consecutive from a prior link drop onto a subsequent rescued retry", () => {
    const t0 = 1_700_000_000_000;
    const tracker = new EthercatFramesLostTracker(t0);

    tracker.recordEvent({
      total: 0,
      last_consecutive: 0,
      last_failed_at: null,
      frame_losses_total: 0,
      rescued_retries_total: 0,
      link_drops_total: 0,
    });

    tracker.recordEvent({
      total: 5,
      last_consecutive: 5,
      last_failed_at: t0 + 200,
      frame_losses_total: 0,
      rescued_retries_total: 0,
      link_drops_total: 1,
      carrier_down: true,
    });
    tracker.flush(t0 + 1000);

    tracker.recordEvent({
      total: 5,
      last_consecutive: 5,
      last_failed_at: t0 + 1500,
      frame_losses_total: 1,
      rescued_retries_total: 1,
      link_drops_total: 1,
      carrier_down: false,
    });
    const snapshot = tracker.flush(t0 + 2000);
    const [, flVals] = extractDataFromSeries(snapshot.framesLostPerSec.long);
    const [, mcVals] = extractDataFromSeries(
      snapshot.maxConsecutivePerSec.long,
    );

    expect(flVals.at(-1)).toBe(1);
    expect(mcVals.at(-1)).toBe(0);
    expect(snapshot.stats.burstSeconds).toBe(0);
  });

  it("starts the 1Hz ticker on first event, flushes into ethercatFramesLostHistoryStore, and stops cleanly", async () => {
    vi.useFakeTimers();
    let stopTicker: (() => void) | undefined;
    try {
      const base = 1_700_000_000_000;
      vi.setSystemTime(base);
      vi.resetModules();

      const {
        ethercatFramesLostHistoryStore,
        recordEthercatFramesLostEvent,
        stopEthercatFramesLostTicker,
      } = await import("@/client/ethercatFramesLostHistory");
      stopTicker = stopEthercatFramesLostTicker;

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
        linkDropsTotal: 0,
        linkDropSeconds: 0,
        rescuedRetriesTotal: 0,
      });

      stopEthercatFramesLostTicker();
      vi.advanceTimersByTime(3000);
      expect(listener).toHaveBeenCalledTimes(1);

      unsub();
    } finally {
      stopTicker?.();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
