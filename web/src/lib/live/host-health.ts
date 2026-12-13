/**
 * Which upstream servers have treated this device well lately.
 *
 * Twenty copies of a match served from one host are one copy: when that host
 * chokes, they all choke together. Two ideas live here:
 *
 * - `diversify` orders a ranked list so the next copy after a failure comes
 *   from a different server whenever one exists.
 * - A small per-device book remembers which servers stalled or died, and the
 *   memory fades (half-life 30 min), so a bad night does not ban a host for
 *   good. It lives in the browser because that is where the stalls happen;
 *   the serverless side forgets everything between requests.
 */

export interface HostRecord {
  bad: number;
  good: number;
  at: number;
}
export type HostBook = Record<string, HostRecord>;

const HALF_LIFE_MS = 30 * 60_000;
const MAX_HOSTS = 60;

function decay(record: HostRecord, now: number): HostRecord {
  const factor = Math.pow(0.5, Math.max(0, now - record.at) / HALF_LIFE_MS);
  return { bad: record.bad * factor, good: record.good * factor, at: now };
}

export function noteHost(book: HostBook, host: string | undefined, outcome: "good" | "bad", now: number): HostBook {
  if (!host) return book;
  const current = book[host] ? decay(book[host]!, now) : { bad: 0, good: 0, at: now };
  if (outcome === "bad") current.bad += 1;
  else current.good += 1;
  const next = { ...book, [host]: current };
  const hosts = Object.keys(next);
  if (hosts.length > MAX_HOSTS) {
    hosts.sort((a, b) => next[a]!.at - next[b]!.at);
    for (const old of hosts.slice(0, hosts.length - MAX_HOSTS)) delete next[old];
  }
  return next;
}

/** 0 for a clean or unknown host, approaching 1 for one that keeps failing. */
export function hostPenalty(book: HostBook, host: string | undefined, now: number): number {
  if (!host || !book[host]) return 0;
  const { bad, good } = decay(book[host]!, now);
  if (bad < 0.5) return 0;
  return bad / (bad + good + 1);
}

/** Round-robin across hosts, keeping each host's own order. */
export function diversify<T>(items: T[], hostOf: (item: T) => string | undefined): T[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = hostOf(item) ?? "";
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  const out: T[] = [];
  const queues = [...groups.values()];
  while (out.length < items.length) {
    for (const queue of queues) {
      const next = queue.shift();
      if (next !== undefined) out.push(next);
    }
  }
  return out;
}

/**
 * Ranked server order, then this device's memory: copies on a host that has
 * been failing here move behind the others, without being removed (it may be
 * the only one that carries the match).
 */
export function orderForDevice<T extends { host?: string }>(sources: T[], book: HostBook, now: number): T[] {
  const indexed = sources.map((source, index) => ({ source, index, penalty: hostPenalty(book, source.host, now) }));
  indexed.sort((a, b) => (a.penalty >= 0.5 ? 1 : 0) - (b.penalty >= 0.5 ? 1 : 0) || a.index - b.index);
  return diversify(indexed.map((entry) => entry.source), (source) => source.host);
}

export function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname || undefined;
  } catch {
    return undefined;
  }
}
