import { blobStorageEnabled } from "@/lib/state/blob";
import { logger } from "@/lib/logger";
import type { Channel } from "./types";

/**
 * A copy of the channel index shared by every server instance.
 *
 * On Vercel a fresh instance starts with empty memory and used to fetch all
 * catalogs (18 for the sports addon) before it could list a channel or open
 * one: 2.8 s for the list and up to 10 s for a channel page. The last index
 * any instance built is kept in Blob, so a cold instance answers from it at
 * once and refreshes behind it.
 */
export const SNAPSHOT_PATH = "fubol/channels-index.json";
/** Older than this, the snapshot is not shown: "Live Now" would be wrong. */
export const SNAPSHOT_MAX_AGE_MS = 15 * 60_000;
const WRITE_EVERY_MS = 3 * 60_000;

interface Snapshot {
  at: number;
  channels: Channel[];
}

let lastWrite = 0;

export function usableSnapshot(input: unknown, now = Date.now()): Snapshot | null {
  if (!input || typeof input !== "object") return null;
  const { at, channels } = input as Partial<Snapshot>;
  if (typeof at !== "number" || !Array.isArray(channels) || channels.length === 0) return null;
  if (now - at > SNAPSHOT_MAX_AGE_MS || at > now + 60_000) return null;
  return { at, channels };
}

export async function readIndexSnapshot(timeoutMs = 1500): Promise<Snapshot | null> {
  if (!blobStorageEnabled()) return null;
  try {
    const { get } = await import("@vercel/blob");
    const read = (async () => {
      const result = await get(SNAPSHOT_PATH, { access: "private", useCache: false });
      if (!result || result.statusCode !== 200 || !result.stream) return null;
      return usableSnapshot(JSON.parse(await new Response(result.stream).text()));
    })();
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
    return await Promise.race([read, timeout]);
  } catch (error) {
    logger.warn("channel_snapshot_read_failed", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

export function writeIndexSnapshot(channels: Channel[], now = Date.now()): void {
  if (!blobStorageEnabled() || channels.length === 0 || now - lastWrite < WRITE_EVERY_MS) return;
  lastWrite = now;
  void (async () => {
    try {
      const { put } = await import("@vercel/blob");
      await put(SNAPSHOT_PATH, JSON.stringify({ at: now, channels } satisfies Snapshot), {
        access: "private",
        allowOverwrite: true,
        contentType: "application/json",
        cacheControlMaxAge: 60,
      });
    } catch (error) {
      lastWrite = 0;
      logger.warn("channel_snapshot_write_failed", { error: error instanceof Error ? error.message : String(error) });
    }
  })();
}
