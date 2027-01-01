import { describe, expect, it, vi } from "vitest";
import {
  EthercatFramesLostTracker,
  type EthercatFramesLostEventPayload,
} from "@/client/ethercatFramesLostHistory";
import { extractDataFromSeries } from "@/lib/timeseries";

const T0 = 1_700_000_000_000;

function makePayload(
  overrides: Partial<EthercatFramesLostEventPayload> = {},
): EthercatFramesLostEventPayload {
  return {
    total: 0,
    last_consecutive: 0,
    last_failed_at: null,
    ...overrides,
  };
}

describe("EthercatFramesLostTracker", () => {
  it("sets baseline on first event without inventing a fake spike", () => {
    const tracker = new EthercatFramesLostTracker(T0);
    tracker.recordEvent(
      makePayload({
        total: 42,
        last_consecutive: 7,
        last_failed_at: T0 - 5000,
      }),
    );
    const snapshot = tracker.flush(T0 + 1000);
    const [flTs, flVals] = extractDataFromSeries(
      snapshot.framesLostPerSec.long,
    );
    const [mcTs, mcVals] = extractDataFromSeries(
      snapshot.maxConsecutivePerSec.long,
    );
    const [ldTs, ldVals] = extractDataFromSeries(snapshot.linkDropsPerSec.long);

    expect(flTs).toEqual([T0 - 1000, T0, T0 + 1000]);
    expect(mcTs).toEqual(flTs);
    expect(ldTs).toEqual(flTs);
    expect(flVals).toEqual([0, 0, 0]);
    expect(mcVals).toEqual([0, 0, 0]);
    expect(ldVals).toEqual([0, 0, 0]);
    expect(snapshot.stats).toEqual({
      peakPerSec: 0,
      peakConsecutive: 0,
      singleFrameGlitchSeconds: 0,
      burstSeconds: 0,
    });
  });

  it("accumulates multiple events in the same 1s bucket without dropping spikes", () => {
    const tracker = new EthercatFramesLostTracker(T0);
    tracker.recordEvent(makePayload());
    tracker.recordEvent(
      makePayload({ total: 2, last_consecutive: 2, last_failed_at: T0 + 100 }),
    );
    tracker.recordEvent(
      makePayload({ total: 7, last_consecutive: 5, last_failed_at: T0 + 400 }),
    );
    tracker.recordEvent(
      makePayload({ total: 10, last_consecutive: 3, last_failed_at: T0 + 700 }),
    );

    const snapshot = tracker.flush(T0 + 1000);
    expect(
      extractDataFromSeries(snapshot.framesLostPerSec.long)[1].at(-1),
    ).toBe(10);
    expect(
      extractDataFromSeries(snapshot.maxConsecutivePerSec.long)[1].at(-1),
    ).toBe(5);
    expect(snapshot.stats).toEqual({
      peakPerSec: 10,
      peakConsecutive: 5,
      singleFrameGlitchSeconds: 0,
      burstSeconds: 1,
    });
  });

  it("distinguishes isolated single-frame glitches from consecutive bursts", () => {
    const tracker = new EthercatFramesLostTracker(T0);
    tracker.recordEvent(makePayload());

    tracker.recordEvent(
      makePayload({ total: 1, last_consecutive: 1, last_failed_at: T0 + 500 }),
    );
    tracker.flush(T0 + 1000);
    tracker.flush(T0 + 2000);

    tracker.recordEvent(
      makePayload({ total: 2, last_consecutive: 1, last_failed_at: T0 + 2100 }),
    );
    tracker.recordEvent(
      makePayload({ total: 3, last_consecutive: 1, last_failed_at: T0 + 2700 }),
    );
    tracker.flush(T0 + 3000);

    tracker.recordEvent(
      makePayload({ total: 7, last_consecutive: 4, last_failed_at: T0 + 3500 }),
    );
    const snapshot = tracker.flush(T0 + 4000);

    expect(extractDataFromSeries(snapshot.framesLostPerSec.long)[1]).toEqual([
      0, 0, 1, 0, 2, 4,
    ]);
    expect(
      extractDataFromSeries(snapshot.maxConsecutivePerSec.long)[1],
    ).toEqual([0, 0, 1, 0, 1, 4]);
    expect(snapshot.stats).toEqual({
      peakPerSec: 4,
      peakConsecutive: 4,
      singleFrameGlitchSeconds: 2,
      burstSeconds: 1,
    });
  });

  it("tracks link drops separately from frame losses including rescued retries", () => {
    const tracker = new EthercatFramesLostTracker(T0);
    tracker.recordEvent(
      makePayload({
        frame_losses_total: 0,
        rescued_retries_total: 0,
        link_drops_total: 0,
      }),
    );
    tracker.recordEvent(
      makePayload({
        last_failed_at: T0 + 200,
        frame_losses_total: 2,
        rescued_retries_total: 2,
        link_drops_total: 0,
      }),
    );
    tracker.flush(T0 + 1000);

    tracker.recordEvent(
      makePayload({
        total: 5,
        last_consecutive: 5,
        last_failed_at: T0 + 1500,
        frame_losses_total: 2,
        rescued_retries_total: 2,
        link_drops_total: 1,
        carrier_down: true,
      }),
    );
    const snapshot = tracker.flush(T0 + 2000);

    expect(extractDataFromSeries(snapshot.framesLostPerSec.long)[1]).toEqual([
      0, 0, 2, 0,
    ]);
    expect(extractDataFromSeries(snapshot.linkDropsPerSec.long)[1]).toEqual([
      0, 0, 0, 1,
    ]);
    expect(snapshot.stats).toEqual({
      peakPerSec: 2,
      peakConsecutive: 0,
      singleFrameGlitchSeconds: 0,
      burstSeconds: 0,
    });
  });

  it("ignores duplicate events with unchanged total and recovers to 0", () => {
    const tracker = new EthercatFramesLostTracker(T0);
    tracker.recordEvent(
      makePayload({ total: 5, last_consecutive: 2, last_failed_at: T0 }),
    );
    tracker.recordEvent(
      makePayload({ total: 8, last_consecutive: 3, last_failed_at: T0 + 200 }),
    );
    tracker.recordEvent(
      makePayload({ total: 8, last_consecutive: 3, last_failed_at: T0 + 300 }),
    );
    tracker.flush(T0 + 1000);
    const recovered = tracker.flush(T0 + 2000);

    expect(extractDataFromSeries(recovered.framesLostPerSec.long)[1]).toEqual([
      0, 0, 3, 0,
    ]);
    expect(
      extractDataFromSeries(recovered.maxConsecutivePerSec.long)[1],
    ).toEqual([0, 0, 3, 0]);
  });

  it("handles runtime restart when cumulative total drops", () => {
    const tracker = new EthercatFramesLostTracker(T0);
    tracker.recordEvent(
      makePayload({ total: 100, last_consecutive: 5, last_failed_at: T0 }),
    );
    tracker.flush(T0 + 1000);

    tracker.recordEvent(
      makePayload({ total: 2, last_consecutive: 2, last_failed_at: T0 + 1500 }),
    );
    const snapshot = tracker.flush(T0 + 2000);
    expect(
      extractDataFromSeries(snapshot.framesLostPerSec.long)[1].at(-1),
    ).toBe(2);
    expect(
      extractDataFromSeries(snapshot.maxConsecutivePerSec.long)[1].at(-1),
    ).toBe(2);
  });

  it("keeps series aligned under 950ms timer jitter", () => {
    const tracker = new EthercatFramesLostTracker(T0);
    tracker.recordEvent(makePayload());
    tracker.recordEvent(
      makePayload({ total: 3, last_consecutive: 3, last_failed_at: T0 + 500 }),
    );
    tracker.flush(T0 + 950);
    const snapshot = tracker.flush(T0 + 1900);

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

  it.each([
    {
      label: "after a hard burst",
      prior: {
        total: 5,
        last_consecutive: 5,
        frame_losses_total: 5,
        link_drops_total: 0,
      },
      retry: {
        total: 5,
        last_consecutive: 5,
        frame_losses_total: 6,
        link_drops_total: 0,
      },
      expectedBurstSeconds: 1,
      expectedPeakConsecutive: 5,
    },
    {
      label: "after a link drop",
      prior: {
        total: 5,
        last_consecutive: 5,
        frame_losses_total: 0,
        link_drops_total: 1,
        carrier_down: true,
      },
      retry: {
        total: 5,
        last_consecutive: 5,
        frame_losses_total: 1,
        link_drops_total: 1,
        carrier_down: false,
      },
      expectedBurstSeconds: 0,
      expectedPeakConsecutive: 0,
    },
  ])(
    "does not replay stale last_consecutive on a rescued retry $label",
    ({ prior, retry, expectedBurstSeconds, expectedPeakConsecutive }) => {
      const tracker = new EthercatFramesLostTracker(T0);
      tracker.recordEvent(
        makePayload({
          frame_losses_total: 0,
          rescued_retries_total: 0,
          link_drops_total: 0,
        }),
      );
      tracker.recordEvent(makePayload({ ...prior, last_failed_at: T0 + 200 }));
      tracker.flush(T0 + 1000);

      tracker.recordEvent(
        makePayload({
          ...retry,
          rescued_retries_total: 1,
          last_failed_at: T0 + 1500,
        }),
      );
      const afterRetry = tracker.flush(T0 + 2000);

      expect(
        extractDataFromSeries(afterRetry.framesLostPerSec.long)[1].at(-1),
      ).toBe(1);
      expect(
        extractDataFromSeries(afterRetry.maxConsecutivePerSec.long)[1].at(-1),
      ).toBe(0);
      expect(afterRetry.stats.burstSeconds).toBe(expectedBurstSeconds);
      expect(afterRetry.stats.peakConsecutive).toBe(expectedPeakConsecutive);
      expect(afterRetry.stats.singleFrameGlitchSeconds).toBe(0);
    },
  );

  it("starts the 1Hz ticker on first event, flushes into store, and stops cleanly", async () => {
    vi.useFakeTimers();
    let stopTicker: (() => void) | undefined;
    try {
      vi.setSystemTime(T0);
      vi.resetModules();
      const {
        ethercatFramesLostHistoryStore,
        recordEthercatFramesLostEvent,
        stopEthercatFramesLostTicker,
      } = await import("@/client/ethercatFramesLostHistory");
      stopTicker = stopEthercatFramesLostTicker;

      const listener = vi.fn();
      const unsub = ethercatFramesLostHistoryStore.subscribe(listener);

      recordEthercatFramesLostEvent(makePayload());
      recordEthercatFramesLostEvent(
        makePayload({
          total: 4,
          last_consecutive: 4,
          last_failed_at: T0 + 300,
        }),
      );
      vi.advanceTimersByTime(1000);

      expect(listener).toHaveBeenCalledTimes(1);
      expect(ethercatFramesLostHistoryStore.getState().stats).toEqual({
        peakPerSec: 4,
        peakConsecutive: 4,
        singleFrameGlitchSeconds: 0,
        burstSeconds: 1,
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
