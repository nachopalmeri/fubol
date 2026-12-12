import { describe, expect, it } from "vitest";
import type { SubtitleCue } from "@/lib/subs/format";
import { checkConstantShift, estimateOffset } from "@/lib/subs/sync";

/** A 40-minute dialogue track with irregular lines and pauses, deterministic. */
function track(): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  let t = 5_000;
  while (t < 40 * 60_000) {
    const length = 1200 + Math.floor(rand() * 3000);
    cues.push({ start: t, end: t + length, text: "x" });
    t += length + 300 + Math.floor(rand() * (rand() < 0.15 ? 9000 : 1500));
  }
  return cues;
}

const reference = track();
const shifted = (ms: number) => reference.map((cue) => ({ ...cue, start: cue.start + ms, end: cue.end + ms }));
/** Same lines retimed for another frame rate: 25 fps played as 23.976. */
const otherFps = reference.map((cue) => ({ ...cue, start: Math.round(cue.start * 1.0427), end: Math.round(cue.end * 1.0427) }));

describe("constant shift check (Stremio auto sync idea)", () => {
  it("accepts a track that is simply late", () => {
    const shape = checkConstantShift(reference, shifted(4_000));
    expect(shape.constant).toBe(true);
    const estimate = estimateOffset(reference, shifted(4_000));
    expect(Math.abs(estimate.offsetMs + 4_000)).toBeLessThanOrEqual(150);
    expect(estimate.confidence).toBeGreaterThan(0.5);
  });

  it("refuses a track cut for another frame rate, where no single shift works", () => {
    // 0.2 % over 40 minutes is ~5 s: the two halves measure ~2.4 s apart.
    const slower = reference.map((cue) => ({ ...cue, start: Math.round(cue.start * 1.002), end: Math.round(cue.end * 1.002) }));
    const shape = checkConstantShift(reference, slower);
    expect(shape.constant).toBe(false);
    expect(estimateOffset(reference, slower).confidence).toBe(0);
  });

  it("does not object when it cannot tell", () => {
    expect(checkConstantShift(reference, reference.slice(0, 30)).constant).toBe(true);
    expect(estimateOffset(reference, otherFps).confidence).toBeLessThan(0.5);
  });
});
