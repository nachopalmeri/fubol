import { signToken, verifyToken } from "./crypto";

export interface StreamTokenPayload extends Record<string, unknown> {
  u: string;
  r?: string;
  h?: Record<string, string>;
  s?: string;
  k?: "live" | "vod";
  d?: string;
  /**
   * Addon reference for live channels: the provider's stream URL carries a
   * token bound to the IP that asked for it, so the proxy resolves the addon
   * again instead of replaying a URL that another instance cannot use.
   */
  a?: { i: string; t: string; s: string };
  /**
   * The server instance that resolved `a`. That instance asked from the
   * address the provider bound the URL to, so it can replay `u` as is.
   */
  n?: string;
  /**
   * What the token is for. A token signed for one endpoint must not open
   * another: a subtitle token is not a licence to proxy video, and a stream
   * token is not a licence to start an ffmpeg relay.
   */
  p?: TokenPurpose;
  /** Subtitle tokens: the title the track belongs to. */
  t?: string;
  /** Subtitle tokens: which track this is, so its alignment can be kept apart. */
  i?: string;
}

export type TokenPurpose = "stream" | "relay" | "sub";

const ALLOWED_HEADERS = new Set(["user-agent", "referer", "origin", "accept", "accept-language"]);

export function sanitizeHeaders(headers: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!headers) return undefined;
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (!ALLOWED_HEADERS.has(lower)) continue;
    if (typeof value !== "string" || value.length > 500) continue;
    safe[lower] = value;
  }
  return Object.keys(safe).length ? safe : undefined;
}

/** Identifies this server instance; a new one gets a new id. */
export const INSTANCE_ID = globalThis.crypto.randomUUID().slice(0, 12);

export function signStreamUrl(
  url: string,
  options: {
    referer?: string;
    headers?: Record<string, string>;
    sourceId?: string;
    kind?: "live" | "vod";
    addon?: { i: string; t: string; s: string };
  } = {},
  ttlMs = 6 * 3600_000,
): string {
  const token = signToken(
    {
      u: url,
      p: "stream",
      ...(options.referer ? { r: options.referer } : {}),
      ...(options.headers ? { h: sanitizeHeaders(options.headers) } : {}),
      ...(options.sourceId ? { s: options.sourceId } : {}),
      ...(options.kind ? { k: options.kind } : {}),
      ...(options.addon ? { a: options.addon, n: INSTANCE_ID } : {}),
    },
    ttlMs,
  );
  return `/api/stream?t=${encodeURIComponent(token)}`;
}

export function verifyStreamToken(
  token: string | null | undefined,
  purpose: TokenPurpose,
): StreamTokenPayload | null {
  const payload = verifyToken<StreamTokenPayload>(token);
  if (!payload || payload.p !== purpose || typeof payload.u !== "string") return null;
  return payload;
}

/** Signed URL for the local compatibility relay (re-encodes broken HLS for the browser). */
export function signRelayUrl(
  url: string,
  options: { referer?: string; headers?: Record<string, string>; sourceId?: string; height?: number } = {},
  ttlMs = 6 * 3600_000,
): string {
  const token = signToken(
    {
      u: url,
      p: "relay",
      ...(options.referer ? { r: options.referer } : {}),
      ...(options.headers ? { h: sanitizeHeaders(options.headers) } : {}),
      ...(options.sourceId ? { s: options.sourceId } : {}),
      k: "live",
      d: String(options.height ?? 720),
    },
    ttlMs,
  );
  return `/api/relay/${token}/index.m3u8`;
}

export function signSubtitleUrl(
  url: string,
  ttlMs = 12 * 3600_000,
  extra: { titleId?: string; trackId?: string } = {},
): string {
  // The title reference travels with the token so the server can cache the
  // alignment it computes: the same film has to sync the same way on every
  // device of the house.
  const token = signToken(
    {
      u: url,
      p: "sub",
      k: "vod",
      ...(extra.titleId ? { t: extra.titleId } : {}),
      ...(extra.trackId ? { i: extra.trackId } : {}),
    },
    ttlMs,
  );
  return `/api/subtitles/proxy?t=${encodeURIComponent(token)}`;
}
