/**
 * Playback quality of a live stream, measured in the browser.
 *
 * The old player only reacted to a picture frozen for ten seconds. A match
 * that rebuffers for two seconds every half minute never reaches that line,
 * so the family sat through "se traba todo" while a healthy copy waited in
 * the list. This module keeps the evidence (when each stall started and how
 * long it lasted) and turns it into one decision: keep going, give the
 * player more margin, or move to another copy.
 *
 * Everything here is pure: the player feeds it timestamps and asks for a
 * verdict, so the rules can be tested without a browser or a network.
 */

/** A pause shorter than this is the player catching up, not a stall. */
export const STALL_MIN_MS = 1_200;
/** Window the switch rules look at. */
export const STALL_WINDOW_MS = 120_000;
/** This many stalls inside the window means the copy is not watchable. */
export const STALLS_TO_SWITCH = 3;
/** Or this share of the window spent waiting. */
export const REBUFFER_SHARE_TO_SWITCH = 0.15;

export interface Stall {
  at: number;
  ms: number;
}

export interface PlaybackMeter {
  openedAt: number;
  firstFrameAt: number | null;
  stallStart: number | null;
  stalls: Stall[];
  switches: number;
  errors: number;
}

export function createMeter(now: number): PlaybackMeter {
  return { openedAt: now, firstFrameAt: null, stallStart: null, stalls: [], switches: 0, errors: 0 };
}

export function noteFirstFrame(meter: PlaybackMeter, now: number): void {
  if (meter.firstFrameAt === null) meter.firstFrameAt = now;
}

export function noteWaiting(meter: PlaybackMeter, now: number): void {
  // Before the first frame it is the start-up, which is measured apart.
  if (meter.firstFrameAt === null || meter.stallStart !== null) return;
  meter.stallStart = now;
}

/** Closes an open stall. Returns it when it was long enough to count. */
export function notePlaying(meter: PlaybackMeter, now: number): Stall | null {
  if (meter.stallStart === null) return null;
  const stall = { at: meter.stallStart, ms: now - meter.stallStart };
  meter.stallStart = null;
  if (stall.ms < STALL_MIN_MS) return null;
  meter.stalls.push(stall);
  if (meter.stalls.length > 200) meter.stalls.splice(0, meter.stalls.length - 200);
  return stall;
}

function recent(meter: PlaybackMeter, now: number): Stall[] {
  const list = meter.stalls.filter((stall) => now - stall.at <= STALL_WINDOW_MS);
  if (meter.stallStart !== null && now - meter.stallStart >= STALL_MIN_MS) {
    list.push({ at: meter.stallStart, ms: now - meter.stallStart });
  }
  return list;
}

export type Verdict = "ok" | "more-margin" | "switch";

/**
 * One stall buys the player more buffer. Repeated stalls mean the copy (or
 * its server) cannot keep up, and more buffer only delays the next one, so
 * the copy is left behind when there is another to try.
 */
export function stallVerdict(meter: PlaybackMeter, now: number, hasAlternative: boolean): Verdict {
  const list = recent(meter, now);
  if (list.length === 0) return "ok";
  const watched = Math.min(STALL_WINDOW_MS, now - (meter.firstFrameAt ?? now));
  const waiting = list.reduce((sum, stall) => sum + stall.ms, 0);
  const tooMany = list.length >= STALLS_TO_SWITCH;
  // A share needs some watching behind it: one stall in the first ten
  // seconds is 100 % of nothing.
  const tooLong = watched >= 30_000 && waiting / watched >= REBUFFER_SHARE_TO_SWITCH;
  if ((tooMany || tooLong) && hasAlternative) return "switch";
  return "more-margin";
}

/**
 * How far behind the live edge to play, in seconds. It starts at two
 * segments, the low-delay choice that works on a good CDN, and each real
 * stall adds one more segment, up to three extra (five in all, past the
 * three the HLS spec asks for). Delay grows only where the copy needed it.
 */
export function liveTargetLatency(segmentS: number, stalls: number): number {
  const seg = Number.isFinite(segmentS) && segmentS > 0 ? segmentS : 2;
  const base = Math.min(12, Math.max(3, seg * 2));
  return Math.min(30, base + Math.min(3, Math.max(0, stalls)) * seg);
}

export interface QoeSummary {
  startupMs: number | null;
  watchedMs: number;
  stalls: number;
  stallMs: number;
  rebufferPct: number;
  stallsPerHour: number;
  switches: number;
  errors: number;
}

export function summarize(meter: PlaybackMeter, now: number): QoeSummary {
  const open = meter.stallStart !== null && now - meter.stallStart >= STALL_MIN_MS ? now - meter.stallStart : 0;
  const stallMs = meter.stalls.reduce((sum, stall) => sum + stall.ms, 0) + open;
  const stalls = meter.stalls.length + (open > 0 ? 1 : 0);
  const watchedMs = meter.firstFrameAt === null ? 0 : now - meter.firstFrameAt;
  return {
    startupMs: meter.firstFrameAt === null ? null : meter.firstFrameAt - meter.openedAt,
    watchedMs,
    stalls,
    stallMs,
    rebufferPct: watchedMs > 0 ? Math.round((stallMs / watchedMs) * 1000) / 10 : 0,
    stallsPerHour: watchedMs >= 60_000 ? Math.round((stalls / watchedMs) * 3_600_000 * 10) / 10 : 0,
    switches: meter.switches,
    errors: meter.errors,
  };
}

/** Nearest-rank percentile; null without samples. */
export function percentile(values: number[], p: number): number | null {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank]!;
}
