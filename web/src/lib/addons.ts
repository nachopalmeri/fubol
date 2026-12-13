import { cacheGet, cacheSet } from "./cache";
import { fetchJson, UpstreamError } from "./http";
import { sanitizeUrl, shortHash } from "./crypto";

export interface AddonResource {
  name: string;
  types?: string[];
  idPrefixes?: string[];
}

export interface AddonCatalog {
  type: string;
  id: string;
  name: string;
  extra?: { name: string; isRequired?: boolean; options?: string[] }[];
}

export interface AddonManifest {
  id: string;
  version: string;
  name: string;
  description?: string;
  logo?: string;
  types: string[];
  resources?: (string | AddonResource)[];
  catalogs?: AddonCatalog[];
  idPrefixes?: string[];
  behaviorHints?: {
    /** The addon refuses to serve resources until the user configures it. */
    configurationRequired?: boolean;
    configurable?: boolean;
  };
}

/**
 * True when the addon's own manifest says it cannot serve anything yet. Five of
 * the six registered subtitle providers declare this: their base URL answers
 * `manifest.json` with HTTP 200 and every `subtitles/...` request with 404,
 * because a working install needs a per-user manifest from their configure
 * page. Treating a 200 manifest as "the addon works" is what made them look
 * healthy while returning nothing.
 */
export function needsConfiguration(manifest: AddonManifest): boolean {
  return manifest.behaviorHints?.configurationRequired === true;
}

/** The page where the user obtains their own configured manifest URL. */
export function configureUrlFor(manifestUrl: string): string | null {
  try {
    const url = new URL(manifestUrl);
    url.pathname = `${url.pathname.replace(/\/manifest\.json$/i, "").replace(/\/+$/, "")}/configure`;
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

export interface AddonMetaPreview {
  id: string;
  type: string;
  name: string;
  poster?: string;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  imdbRating?: string;
  runtime?: string;
  genres?: string[];
  /** Set by local source validation, never trusted from an upstream catalog. */
  playableId?: string;
  availabilityCheckedAt?: number;
  /**
   * Torrent sources the providers offered for this title. A browser cannot
   * open them without a resolver (debrid), but the title exists and its
   * sources are real: hiding it would leave the catalog empty.
   */
  p2p?: number;
}

export interface AddonMeta extends AddonMetaPreview {
  sourceNotice?: string;
  sourcePage?: string;
  videos?: {
    id: string;
    title?: string;
    season?: number;
    episode?: number;
    released?: string;
    thumbnail?: string;
    overview?: string;
  }[];
  cast?: string[];
  director?: string[];
  year?: string | number;
}

export interface RawAddonStream {
  url?: string;
  ytId?: string;
  infoHash?: string;
  fileIdx?: number;
  externalUrl?: string;
  name?: string;
  title?: string;
  description?: string;
  behaviorHints?: {
    notWebReady?: boolean;
    bingeGroup?: string;
    filename?: string;
    videoSize?: number;
    /** Stated by some addons (Meteor) instead of being written in the text. */
    seeders?: number;
    proxyHeaders?: { request?: Record<string, string>; response?: Record<string, string> };
  };
}

export interface AddonSubtitle {
  id: string;
  url: string;
  lang: string;
}

export class AddonSetupRequired extends UpstreamError {
  constructor(readonly configureUrl: string | null) {
    super(`La fuente requiere actualizar su configuración${configureUrl ? ` en ${configureUrl}` : " desde su proveedor"}. Completá la verificación del proveedor y guardá el nuevo manifest.`, 409);
    this.name = "AddonSetupRequired";
  }
}

/**
 * The live provider answers a burst of stream requests with a fake stream named
 * "Rate limit reached … Please wait 2 min" that points at its settings page.
 * Reported as "this match has no broadcast yet", it sent people away from a
 * match that would have played two minutes later.
 */
export class AddonRateLimited extends UpstreamError {
  constructor(readonly waitMinutes: number) {
    super(`El proveedor pidió esperar ${waitMinutes} min: hubo demasiados pedidos seguidos.`, 429);
    this.name = "AddonRateLimited";
  }
}

const RATE_LIMIT = /rate limit|too many (stream )?requests/i;

/** Some providers return an installation notice disguised as a video stream. */
export function usableAddonStreams(streams: RawAddonStream[]): RawAddonStream[] {
  let setup: AddonSetupRequired | null = null;
  let limited: AddonRateLimited | null = null;
  const playable = streams.filter((stream) => {
    const text = `${stream.name ?? ""} ${stream.title ?? ""} ${stream.description ?? ""}`;
    if (RATE_LIMIT.test(text)) {
      const minutes = Number(text.match(/wait\s+(\d+)\s*min/i)?.[1] ?? 2);
      limited = new AddonRateLimited(Math.min(30, Math.max(1, minutes || 2)));
      return false;
    }
    if (!/please reinstall|reinstall the addon|update.{0,20}addon link|addon.{0,20}reconfigur/i.test(`${stream.name ?? ""} ${stream.title ?? ""}`)) return true;
    let configureUrl: string | null = null;
    try {
      const url = new URL(stream.url ?? stream.externalUrl ?? "");
      if (url.protocol === "https:" && url.hostname === "sports.highfly.to" && url.pathname === "/configure" && !url.username && !url.password) {
        configureUrl = "https://sports.highfly.to/configure";
      }
    } catch { /* An instruction without a URL is still not video. */ }
    setup = new AddonSetupRequired(configureUrl);
    return false;
  });
  if (playable.length === 0 && setup) throw setup;
  if (playable.length === 0 && limited) throw limited;
  return playable;
}

export interface AddonRef {
  id: string;
  name: string;
  url: string;
  kind: "vod" | "subs" | "live" | "meta";
}

export function normalizeManifestUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("Manifest vacío");
  const url = new URL(trimmed);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("El manifest debe ser http/https");
  }
  if (!/manifest\.json$/i.test(url.pathname)) {
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/manifest.json`;
  }
  return url.toString();
}

function endpoint(manifestUrl: string, path: string): string {
  const url = new URL(manifestUrl);
  const basePath = url.pathname.replace(/\/manifest\.json$/i, "").replace(/\/+$/, "");
  const suffix = path.replace(/^\/+/, "");
  url.pathname = `${basePath}/${suffix}`;
  return url.toString();
}

/**
 * Slow origins: Sports Streams answers in ~10 s from Argentina (measured
 * 2026-12-08, 10.2–11.4 s for its bare root), so 12 s cut it off from a
 * home install while Vercel, closer to it, got through.
 */
const MANIFEST_TIMEOUT_MS = 25_000;
const CATALOG_TIMEOUT_MS = 25_000;

/**
 * One request per manifest while it is in flight. Sports Streams is eighteen
 * live sources sharing one manifest; at startup all eighteen asked for it at
 * once, and the slow origin timed every one of them out.
 */
const manifestsInFlight = new Map<string, Promise<AddonManifest>>();

export async function getManifest(manifestUrl: string, ttlMs = 30 * 60_000): Promise<AddonManifest> {
  const normalized = normalizeManifestUrl(manifestUrl);
  const cacheKey = `addon:manifest:${normalized}`;
  const cached = cacheGet<AddonManifest>(cacheKey);
  if (cached) return cached;
  const pending = manifestsInFlight.get(normalized);
  if (pending) return pending;
  const request = (async () => {
    const { data } = await fetchJson<AddonManifest>(normalized, { timeoutMs: MANIFEST_TIMEOUT_MS });
    if (!data || typeof data.id !== "string" || typeof data.name !== "string") {
      throw new UpstreamError("Manifest inválido", 502);
    }
    cacheSet(cacheKey, data, ttlMs);
    return data;
  })().finally(() => manifestsInFlight.delete(normalized));
  manifestsInFlight.set(normalized, request);
  return request;
}

function resourceNames(manifest: AddonManifest): string[] {
  return (manifest.resources ?? []).map((resource) =>
    typeof resource === "string" ? resource : resource.name,
  );
}

export function supports(manifest: AddonManifest, resource: "catalog" | "meta" | "stream" | "subtitles"): boolean {
  return resourceNames(manifest).includes(resource);
}

function extraPath(extra: Record<string, string | number | undefined>): string {
  const parts = Object.entries(extra)
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return parts.length ? `/${parts.join("&")}` : "";
}

/**
 * At most six catalog requests per host at once. Eighteen Sports Streams
 * categories fired together made its Cloudflare front answer 525 to fifteen
 * of them (measured 2026-12-08); queued, they go through.
 */
const HOST_SLOTS = 6;
const hostQueues = new Map<string, { active: number; waiting: (() => void)[] }>();

export async function withHostSlot<T>(url: string, task: () => Promise<T>): Promise<T> {
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return task();
  }
  const queue = hostQueues.get(host) ?? { active: 0, waiting: [] };
  hostQueues.set(host, queue);
  if (queue.active >= HOST_SLOTS) {
    await new Promise<void>((resolve) => queue.waiting.push(resolve));
  }
  queue.active += 1;
  try {
    return await task();
  } finally {
    queue.active -= 1;
    const next = queue.waiting.shift();
    if (next) next();
    else if (queue.active === 0) hostQueues.delete(host);
  }
}

/**
 * Origin 5xx (fetchUpstream reports every one as 502, Cloudflare's 525
 * included) usually clears on a second try a moment later. A timeout (504)
 * is not retried: it would double an already long wait.
 */
const TRANSIENT_STATUS = new Set([502, 503]);

export async function retryTransient<T>(task: () => Promise<T>, delayMs = 1500): Promise<T> {
  try {
    return await task();
  } catch (error) {
    if (!(error instanceof UpstreamError) || !TRANSIENT_STATUS.has(error.status)) throw error;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return task();
  }
}

export async function getCatalog(
  addon: AddonRef,
  type: string,
  catalogId: string,
  extra: Record<string, string | number | undefined> = {},
): Promise<AddonMetaPreview[]> {
  const cacheKey = `addon:catalog:${addon.id}:${shortHash(addon.url, 16)}:${type}:${catalogId}:${JSON.stringify(extra)}`;
  // Live sources already cache the converted channels. A second TTL can
  // repopulate an expired live list with the very same events.
  const cached = addon.kind === "live" ? undefined : cacheGet<AddonMetaPreview[]>(cacheKey);
  if (cached) return cached;
  const path = `catalog/${encodeURIComponent(type)}/${encodeURIComponent(catalogId)}${extraPath(extra)}.json`;
  const target = endpoint(addon.url, path);
  const { data } = await withHostSlot(target, () =>
    retryTransient(() =>
      fetchJson<{ metas?: AddonMetaPreview[] }>(target, {
        timeoutMs: extra.search ? 15000 : CATALOG_TIMEOUT_MS,
      }),
    ),
  );
  const metas = Array.isArray(data.metas) ? data.metas.filter((m) => m && m.id && m.name) : [];
  if (addon.kind !== "live") cacheSet(cacheKey, metas, extra.search ? 3 * 60_000 : 15 * 60_000);
  return metas;
}

export async function getMeta(addon: AddonRef, type: string, id: string): Promise<AddonMeta | null> {
  const cacheKey = `addon:meta:${addon.id}:${shortHash(addon.url, 16)}:${type}:${id}`;
  const cached = cacheGet<AddonMeta>(cacheKey);
  if (cached) return cached;
  const path = `meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`;
  const { data } = await fetchJson<{ meta?: AddonMeta }>(endpoint(addon.url, path), {
    timeoutMs: 12000,
  });
  if (!data.meta) return null;
  cacheSet(cacheKey, data.meta, 60 * 60_000);
  return data.meta;
}

/**
 * Fresh live resolutions shared inside one process for a few seconds. Several
 * relatives opening the match at kickoff, plus the player's own requests, used
 * to ask the provider once each and tripped its rate limit; within one process
 * the egress address is the same, so the token is valid for all of them.
 */
const freshMemo = new Map<string, { at: number; streams: Promise<RawAddonStream[]> }>();

export async function getStreams(
  addon: AddonRef,
  type: string,
  id: string,
  options: { fresh?: boolean; reuseMs?: number } = {},
): Promise<RawAddonStream[]> {
  const cacheKey = `addon:streams:${addon.id}:${shortHash(addon.url, 16)}:${type}:${id}`;
  if (options.fresh && options.reuseMs) {
    const hit = freshMemo.get(cacheKey);
    if (hit && Date.now() - hit.at < options.reuseMs) {
      return usableAddonStreams(await hit.streams);
    }
    const pending = fetchAddonStreams(addon, type, id).catch((error) => {
      freshMemo.delete(cacheKey);
      throw error;
    });
    freshMemo.set(cacheKey, { at: Date.now(), streams: pending });
    if (freshMemo.size > 200) {
      for (const [key, value] of freshMemo) if (Date.now() - value.at > 60_000) freshMemo.delete(key);
    }
    const streams = await pending;
    // A rate-limit placeholder is not worth sharing: drop it so the next
    // attempt after the wait asks again.
    if (streams.some((stream) => RATE_LIMIT.test(`${stream.name ?? ""} ${stream.title ?? ""}`))) freshMemo.delete(cacheKey);
    return usableAddonStreams(streams);
  }
  // `fresh` skips the cache: providers that bind a stream token to the caller's
  // IP hand out a token that only works from the address that asked for it, so
  // a cached URL is dead as soon as the request comes from another instance.
  const cached = options.fresh ? undefined : cacheGet<RawAddonStream[]>(cacheKey);
  if (cached) return usableAddonStreams(cached);
  const streams = await fetchAddonStreams(addon, type, id);
  // A fresh resolution is not cached: the URL it returns only works for the
  // address that asked for it, and a cached copy would be replayed by another
  // instance that cannot use it.
  if (!options.fresh) cacheSet(cacheKey, streams, 2 * 60_000);
  return usableAddonStreams(streams);
}

async function fetchAddonStreams(addon: AddonRef, type: string, id: string): Promise<RawAddonStream[]> {
  const path = `stream/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`;
  // Live addons sit behind Cloudflare fronts that answer 500/502/525 under
  // load; one quick retry turned most of those into a picture.
  const target = endpoint(addon.url, path);
  const { data } = await withHostSlot(target, () =>
    retryTransient(() => fetchJson<{ streams?: RawAddonStream[] }>(target, { timeoutMs: 20000 })),
  );
  return Array.isArray(data.streams) ? data.streams : [];
}

export async function getAddonSubtitles(
  addon: AddonRef,
  type: string,
  id: string,
  extra: Record<string, string | number | undefined> = {},
): Promise<AddonSubtitle[]> {
  const path = `subtitles/${encodeURIComponent(type)}/${encodeURIComponent(id)}${extraPath(extra)}.json`;
  const cacheKey = `addon:subs:${addon.id}:${shortHash(addon.url, 16)}:${path}`;
  const cached = cacheGet<AddonSubtitle[]>(cacheKey);
  if (cached) return cached;
  const { data } = await fetchJson<{ subtitles?: AddonSubtitle[] }>(endpoint(addon.url, path), {
    timeoutMs: 15000,
  });
  const subtitles = (Array.isArray(data.subtitles) ? data.subtitles : []).filter(
    (sub) => sub && typeof sub.url === "string" && typeof sub.lang === "string",
  );
  cacheSet(cacheKey, subtitles, 10 * 60_000);
  return subtitles;
}

export function addonLabel(addon: AddonRef): string {
  return addon.name || sanitizeUrl(addon.url);
}
