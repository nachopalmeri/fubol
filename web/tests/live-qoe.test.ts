import { describe, expect, it } from "vitest";
import { createMeter, liveTargetLatency, noteFirstFrame, notePlaying, noteWaiting, percentile, stallVerdict, summarize } from "@/lib/live/qoe";
import { diversify, hostPenalty, noteHost, orderForDevice } from "@/lib/live/host-health";

function stall(meter: ReturnType<typeof createMeter>, at: number, ms: number) {
  noteWaiting(meter, at);
  notePlaying(meter, at + ms);
}

describe("playback meter", () => {
  it("ignores short catch-up pauses and the start-up", () => {
    const m = createMeter(0);
    noteWaiting(m, 100); // before first frame: start-up, not a stall
    noteFirstFrame(m, 2_000);
    stall(m, 5_000, 400);
    expect(m.stalls).toHaveLength(0);
    expect(summarize(m, 62_000).startupMs).toBe(2_000);
  });

  it("asks for more margin after one stall and a switch after repeated ones", () => {
    const m = createMeter(0);
    noteFirstFrame(m, 1_000);
    stall(m, 20_000, 2_000);
    expect(stallVerdict(m, 30_000, true)).toBe("more-margin");
    stall(m, 50_000, 2_000);
    stall(m, 80_000, 2_000);
    expect(stallVerdict(m, 90_000, true)).toBe("switch");
    // With nowhere to go, it keeps the copy and widens the buffer.
    expect(stallVerdict(m, 90_000, false)).toBe("more-margin");
  });

  it("switches when a long share of the window is spent waiting", () => {
    const m = createMeter(0);
    noteFirstFrame(m, 0);
    stall(m, 30_000, 12_000);
    expect(stallVerdict(m, 60_000, true)).toBe("switch");
  });

  it("forgets stalls older than the window", () => {
    const m = createMeter(0);
    noteFirstFrame(m, 0);
    stall(m, 10_000, 2_000);
    stall(m, 20_000, 2_000);
    stall(m, 30_000, 2_000);
    expect(stallVerdict(m, 200_000, true)).toBe("ok");
  });

  it("reports stalls per hour and rebuffer share", () => {
    const m = createMeter(0);
    noteFirstFrame(m, 0);
    stall(m, 60_000, 6_000);
    const s = summarize(m, 600_000);
    expect(s.stalls).toBe(1);
    expect(s.rebufferPct).toBe(1);
    expect(s.stallsPerHour).toBe(6);
  });

  it("grows the latency target by one segment per stall, bounded", () => {
    expect(liveTargetLatency(2, 0)).toBe(4);
    expect(liveTargetLatency(6, 0)).toBe(12);
    expect(liveTargetLatency(2, 1)).toBe(6);
    expect(liveTargetLatency(6, 9)).toBe(30);
    expect(liveTargetLatency(NaN, 0)).toBe(4);
  });

  it("computes nearest-rank percentiles", () => {
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 100], 95)).toBe(100);
    expect(percentile([], 50)).toBeNull();
  });
});

describe("host diversity", () => {
  it("interleaves copies so the next one is on another server", () => {
    const list = ["a1", "a2", "a3", "b1", "c1"].map((id) => ({ id, host: id[0] }));
    expect(diversify(list, (x) => x.host).map((x) => x.id)).toEqual(["a1", "b1", "c1", "a2", "a3"]);
  });

  it("moves a host that keeps failing on this device to the back, then forgives it", () => {
    let book = {};
    book = noteHost(book, "a", "bad", 0);
    book = noteHost(book, "a", "bad", 0);
    const list = [{ id: 1, host: "a" }, { id: 2, host: "b" }];
    expect(orderForDevice(list, book, 1_000).map((x) => x.id)).toEqual([2, 1]);
    expect(hostPenalty(book, "a", 4 * 60 * 60_000)).toBe(0);
    expect(orderForDevice(list, book, 4 * 60 * 60_000).map((x) => x.id)).toEqual([1, 2]);
  });
});
