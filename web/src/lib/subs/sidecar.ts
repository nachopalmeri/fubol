/**
 * Where the audio-alignment sidecar (ffsubsync) lives.
 *
 * The sidecar runs on a machine at home and is published through a tunnel
 * whose address changes on every restart. An environment variable cannot
 * follow that: it kept pointing at the first tunnel long after it was gone,
 * and audio sync failed in silence. The address therefore lives in the shared
 * state, where the launcher writes it each time it publishes the tunnel; the
 * environment variable remains the fallback for a fixed deployment (Docker).
 */
import { getSetting } from "../state/settings";

export const SUBSYNC_URL_KEY = "subsyncUrl";
export const SUBSYNC_TOKEN_KEY = "subsyncToken";

export interface SubsyncTarget {
  base: string;
  /** Shared secret the sidecar asks for when it was started with one. */
  token: string | null;
}

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim().replace(/\/+$/, "");
  return trimmed ? trimmed : undefined;
}

async function answers(base: string, timeoutMs: number): Promise<boolean> {
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

let alive: { at: number; base: string; ok: boolean } | null = null;

/** The addresses the sidecar may be at, most specific first. */
async function candidates(): Promise<SubsyncTarget[]> {
  const list: SubsyncTarget[] = [];
  let token: string | undefined;
  try {
    const stored = clean(await getSetting(SUBSYNC_URL_KEY));
    token = (await getSetting(SUBSYNC_TOKEN_KEY))?.trim() || undefined;
    if (stored) list.push({ base: stored, token: token ?? null });
  } catch {
    // The state read can fail on a cold start: the environment still applies.
  }
  const fromEnv = clean(process.env.SUBSYNC_URL);
  if (fromEnv && !list.some((item) => item.base === fromEnv)) {
    // Same sidecar reached by another address: without a token of its own,
    // the published one is the one it was started with.
    list.push({ base: fromEnv, token: process.env.SUBSYNC_TOKEN?.trim() || token || null });
  }
  return list;
}

/**
 * The stored tunnel address wins while it answers. When it stopped answering
 * (the tunnel was republished or the machine is off) and the environment
 * names another address, that one is used: a dead stored address used to
 * shadow a sidecar that was running right next to the app.
 */
export async function subsyncTarget(): Promise<SubsyncTarget | null> {
  const list = await candidates();
  const [first, second] = list;
  if (!first) return null;
  if (!second) return first;
  if (!alive || alive.base !== first.base || Date.now() - alive.at > 20_000) {
    alive = { at: Date.now(), base: first.base, ok: await answers(first.base, 2500) };
  }
  return alive.ok ? first : second;
}

export interface SubsyncStatus {
  configured: boolean;
  reachable: boolean;
  url: string | null;
}

let probe: { at: number; url: string; status: SubsyncStatus } | null = null;

/** Whether the sidecar answers right now, measured rather than assumed. */
export async function subsyncStatus(timeoutMs = 4000): Promise<SubsyncStatus> {
  const target = await subsyncTarget();
  if (!target) return { configured: false, reachable: false, url: null };
  // Keyed by address: a republished tunnel is a different service to ask.
  if (probe && probe.url === target.base && Date.now() - probe.at < 20_000) return probe.status;
  const reachable = await answers(target.base, timeoutMs);
  const status: SubsyncStatus = { configured: true, reachable, url: target.base };
  probe = { at: Date.now(), url: target.base, status };
  return status;
}
