import type { SubtitleCue } from "./format";

/** Average time between hearing a line and tapping it. */
export const REACTION_MS = 300;
/** Same ceiling the sync endpoint accepts. */
const MAX_OFFSET_MS = 600_000;

export interface TapCandidate {
  /** Start of the cue in the original file, before any shift. */
  start: number;
  text: string;
}

function clean(text: string): string {
  return text.replace(/<[^>]+>/g, "").replace(/\{[^}]*\}/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Lines a person could be hearing right now: the ones whose shifted start is
 * closest to the video time, in order. The window is wide because the whole
 * point is that the current shift may be wrong by many seconds.
 */
export function nearbyCues(
  cues: SubtitleCue[],
  nowMs: number,
  offsetMs: number,
  count = 6,
  windowMs = 45_000,
): TapCandidate[] {
  const seen = new Set<string>();
  const candidates: (TapCandidate & { distance: number })[] = [];
  for (const cue of cues) {
    const text = clean(cue.text);
    if (!text || seen.has(`${cue.start}|${text}`)) continue;
    const distance = Math.abs(cue.start + offsetMs - nowMs);
    if (distance > windowMs) continue;
    seen.add(`${cue.start}|${text}`);
    candidates.push({ start: cue.start, text, distance });
  }
  return candidates
    .sort((a, b) => a.distance - b.distance)
    .slice(0, count)
    .sort((a, b) => a.start - b.start)
    .map(({ start, text }) => ({ start, text }));
}

/** The shift that makes `cueStartMs` appear when the person heard it. */
export function offsetFromHeard(cueStartMs: number, videoNowMs: number, reactionMs = REACTION_MS): number {
  const raw = videoNowMs - reactionMs - cueStartMs;
  const rounded = Math.round(raw / 100) * 100;
  return Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, rounded)) || 0;
}
