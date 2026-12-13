import { AddonRateLimited, AddonSetupRequired, getStreams, type RawAddonStream } from "../addons";
import { signRelayUrl, signStreamUrl, sanitizeHeaders } from "../stream-token";
import { mapLimit } from "../http";
import { logger } from "../logger";
import { getAllChannels, getChannelById, getLiveSource, normalizeChannelName, relatedChannels } from "./sources";
import { sameMatchName } from "./fixtures";
import { probeSource } from "./probe";
import { relayAvailable } from "./relay";
import { rankProbes } from "./rank";
import { untilFirstOk } from "./first-ok";
import { diversify, hostOf } from "./host-health";
import { detectLanguage, type Lang } from "./language";

const LANG_NAME: Record<Lang, string> = { es: "Español", en: "Inglés", pt: "Portugués", it: "Italiano", de: "Alemán", fr: "Francés" };
import type { Channel, PlaySource, ProbeResult } from "./types";

export interface LiveSession {
  channel: Channel;
  sources: PlaySource[];
  failed: number;
  checkedAt: number;
  notes: string[];
}

interface Candidate {
  url: string;
  label: string;
  channel: Channel;
  headers?: Record<string, string>;
  referer?: string;
  /** Origin is not browser-compatible and must be re-encoded by the local relay. */
  relay?: boolean;
  /** The source asks for a relay but this host cannot run one (serverless). */
  relayBlocked?: boolean;
  relayHeight?: number;
  /** Narration language read from the stream, channel or source name. */
  lang?: Lang | null;
  /**
   * How to ask the addon for this stream again. Providers that bind the
   * stream token to the caller's IP only accept it from the same address, so
   * the proxy re-resolves instead of replaying a URL minted elsewhere.
   */
  addon?: { i: string; t: string; s: string };
}

function addonCandidates(
  channel: Channel,
  source: { id: string; name: string; url: string },
  streams: RawAddonStream[],
): Candidate[] {
  const candidates: Candidate[] = [];
  for (const stream of streams) {
    if (!stream.url) continue;
    const requestHeaders = sanitizeHeaders(stream.behaviorHints?.proxyHeaders?.request);
    const height = /2160p|4k/i.test(`${stream.name} ${stream.title}`)
      ? 2160
      : /1080p/i.test(`${stream.name} ${stream.title}`)
        ? 1080
        : /720p/i.test(`${stream.name} ${stream.title}`)
          ? 720
          : null;
    candidates.push({
      url: stream.url,
      label: `${source.name}${height ? ` · ${height}p` : ""}`,
      lang: detectLanguage(stream.name, stream.title, stream.description),
      channel,
      headers: requestHeaders,
      addon: { i: channel.addon!.itemId, t: channel.addon!.type, s: channel.addon!.addonId },
    });
  }
  return candidates;
}

/** How long one fresh answer from the live addon is shared inside a process. */
export const LIVE_REUSE_MS = 20_000;

/** A backup provider gets this long; the main one is not held back by it. */
const BACKUP_RESOLVE_MS = 6_000;

function hostOfUrl(url: string | undefined): string {
  try {
    return url ? new URL(url).hostname : "";
  } catch {
    return "";
  }
}

async function resolveAddonChannel(channel: Channel): Promise<Candidate[]> {
  if (!channel.addon) return [];
  const source = await getLiveSource(channel.sourceId);
  if (!source) throw new Error("Fuente de addon no encontrada");
  const ref = { id: channel.sourceId, name: channel.sourceName, url: source.url, kind: "live" as const };
  const streams = await getStreams(ref, channel.addon.type, channel.addon.itemId, { fresh: true, reuseMs: LIVE_REUSE_MS });
  return addonCandidates(channel, source, streams);
}

/**
 * Providers that just failed or timed out are skipped for a while, so one
 * dead addon does not add its whole timeout to every viewer's start.
 */
const BACKUP_COOLDOWN_MS = 2 * 60_000;
const providerCooldown = new Map<string, number>();

async function resolveBackup(item: Channel, host: string): Promise<Candidate[]> {
  const timeout = new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), BACKUP_RESOLVE_MS));
  try {
    const result = await Promise.race([resolveAddonChannel(item), timeout]);
    if (result === "timeout") {
      providerCooldown.set(host, Date.now() + BACKUP_COOLDOWN_MS);
      return [];
    }
    return result;
  } catch {
    providerCooldown.set(host, Date.now() + BACKUP_COOLDOWN_MS);
    return [];
  }
}

/**
 * Real redundancy: the same match from other providers. Other addon
 * companies (usually other servers) are asked once each; sources with fixed
 * URLs (m3u, hls, xtream) cost no request at all.
 */
async function gatherBackups(channel: Channel): Promise<Candidate[]> {
  const channelId = channel.id;
  const out: Candidate[] = [];
  const byName = await relatedChannels(channel, 8);
  // Providers spell clubs differently; the match itself is what must agree.
  const seenIds = new Set(byName.map((item) => item.id));
  const byMatch = (await getAllChannels()).filter(
    (item) => item.id !== channel.id && !item.drm && !seenIds.has(item.id) && sameMatchName(item.name, channel.name),
  );
  const related = [...byName, ...byMatch.slice(0, 8)];
  const mainHost = hostOfUrl((await getLiveSource(channel.sourceId))?.url);
  // Up to two listings per provider: PlavioLive lists one match per origin
  // (RoxieStreams, SportsFree), each on its own servers.
  const perProvider = new Map<string, number>();
  const otherAddons: { item: Channel; host: string }[] = [];
  const skipped: string[] = [];
  for (const item of related) {
    if (!item.addon || item.sourceId === channel.sourceId) continue;
    const host = hostOfUrl((await getLiveSource(item.sourceId))?.url);
    if (!host || host === mainHost || (perProvider.get(host) ?? 0) >= 2) continue;
    perProvider.set(host, (perProvider.get(host) ?? 0) + 1);
    if ((providerCooldown.get(host) ?? 0) > Date.now()) {
      skipped.push(item.sourceName ?? host);
      continue;
    }
    otherAddons.push({ item, host });
    if (otherAddons.length >= 4) break;
  }
  const resolved = await Promise.all(otherAddons.map(({ item, host }) => resolveBackup(item, host)));
  for (const list of resolved) out.push(...list.slice(0, 3));
  logger.info("live_session_providers", {
    channelId,
    related: related.length,
    asked: otherAddons.map(({ item }, index) => ({ source: item.sourceName, copies: resolved[index]?.length ?? 0 })),
    skipped,
  });
  for (const item of related) {
    if (item.addon || item.sourceId === channel.sourceId || item.urls.length === 0) continue;
    for (const url of item.urls) {
      out.push({
        url,
        label: `${item.sourceName} · respaldo`,
        lang: detectLanguage(item.name, item.group, item.sourceName),
        channel: item,
        headers: item.headers,
      });
    }
  }
  return out;
}

export async function buildLiveSession(channelId: string, maxSources = 12): Promise<LiveSession> {
  const channel = await getChannelById(channelId);
  if (!channel) throw new Error("Canal no encontrado");

  const notes: string[] = [];
  let setupRequired: AddonSetupRequired | null = null;
  let rateLimited: AddonRateLimited | null = null;
  let candidates: Candidate[] = [];

  const started = Date.now();
  // Backups are gathered while the main provider answers, not after it, and
  // they still count when the main provider fails or asks to wait.
  const backupsPromise = channel.addon ? gatherBackups(channel) : Promise.resolve(null);
  if (channel.addon) {
    try {
      candidates = await resolveAddonChannel(channel);
    } catch (error) {
      if (error instanceof AddonSetupRequired) setupRequired = error;
      if (error instanceof AddonRateLimited) rateLimited = error;
      notes.push(
        error instanceof AddonSetupRequired
          ? "La fuente necesita actualizar su configuración"
          : error instanceof AddonRateLimited
            ? `El proveedor de canales pidió esperar: hubo demasiados pedidos seguidos. Probá de nuevo en ${error.waitMinutes} min.`
            : "El addon de vivo no respondió",
      );
      logger.warn("addon_live_resolve_failed", { channelId, error });
    }
  }

  const extra = await backupsPromise;
  if (extra) candidates.push(...extra);

  if (candidates.length === 0) {
    const siblings = await relatedChannels(channel, 5);
    const all = [channel, ...siblings];
    const configs = new Map(
      await Promise.all(
        all.map(async (item) => [item.id, (await getLiveSource(item.sourceId))?.config] as const),
      ),
    );
    const canRelay = relayAvailable();
    candidates = all.flatMap((item) => {
      const config = configs.get(item.id);
      const wantsRelay = config?.relay === true;
      return item.urls.map((url) => ({
        url,
        label:
          item.id === channel.id
            ? item.sourceName
            : `${item.sourceName} · ${normalizeChannelName(item.name) === normalizeChannelName(channel.name) ? "espejo" : item.name}`,
        channel: item,
        lang: detectLanguage(item.name, item.group, item.sourceName),
        headers: item.headers,
        relay: wantsRelay && canRelay,
        relayBlocked: wantsRelay && !canRelay,
        relayHeight: config?.relayHeight,
      }));
    });
  }

  const unique = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const key = `${candidate.relay ? "relay:" : ""}${candidate.url}`;
    if (!unique.has(key)) unique.set(key, candidate);
  }
  // Every provider gets a seat: the main one used to fill the whole budget
  // with its own copies (all on one server) and the backups from other
  // companies were cut before anyone measured them.
  const bySource = new Map<string, Candidate[]>();
  for (const candidate of unique.values()) {
    const key = candidate.channel.sourceId;
    bySource.set(key, [...(bySource.get(key) ?? []), candidate]);
  }
  const perSource = Math.max(2, Math.floor(maxSources / Math.max(1, bySource.size)));
  const list = diversify(
    [...bySource.values()].flatMap((group) => group.slice(0, perSource)),
    (candidate) => candidate.channel.sourceId,
  ).slice(0, maxSources);

  if (list.length === 0) {
    if (setupRequired) throw setupRequired;
    // "No sources configured" read as a setup problem; it is a short wait.
    if (rateLimited) throw rateLimited;
    // An addon channel has no fixed URLs: when its addon failed, "no sources
    // configured" sent people to the panel for a problem a retry fixes.
    if (channel.addon && notes.includes("El addon de vivo no respondió")) {
      throw new Error("La fuente de este canal no respondió. Probá de nuevo en unos segundos.");
    }
    throw new Error("Este canal no tiene fuentes configuradas");
  }

  const probe = (candidate: Candidate, timeoutMs: number) =>
    probeSource(candidate.url, {
      sourceId: candidate.channel.sourceId,
      channelId: candidate.channel.id,
      headers: candidate.headers,
      referer: candidate.referer,
      timeoutMs,
    });

  const resolvedAt = Date.now();
  // Every candidate at once with one generous budget; the first good answer
  // wins (see first-ok.ts). A slow restreamer gets 15 s, more than the old
  // 7 s first round, without making a fast one wait for it.
  const first = await untilFirstOk(
    list,
    async (candidate) => ({ candidate, probe: await probe(candidate, 15_000) }),
    (entry) => entry.probe.ok,
  );
  let probes = first.done.map((entry) => entry.result);

  // A restreamer that throttles a burst of parallel requests fails the whole
  // round quickly. Only then retry one at a time: after a round that already
  // ran out its 15 s, another 12 s per candidate would only add waiting.
  const roundMs = Date.now() - resolvedAt;
  if (!probes.some((entry) => entry.probe.ok) && probes.length > 0 && roundMs < 8000) {
    logger.info("live_session_probe_retry", { channelId, candidates: probes.length });
    const retried = await mapLimit(probes, 1, async (entry) => ({
      candidate: entry.candidate,
      probe: await probe(entry.candidate, 12_000),
    }));
    probes = retried.map((entry, index) => (entry.probe.ok ? entry : probes[index] ?? entry));
  }

  logger.info("live_session_timing", {
    channelId,
    resolveMs: resolvedAt - started,
    probeMs: Date.now() - resolvedAt,
    candidates: list.length,
  });

  const rejected = probes.filter((entry) => !entry.probe.ok);
  if (rejected.length > 0) {
    logger.info("live_session_rejected", {
      channelId,
      rejected: rejected.map((entry) => ({ source: entry.candidate.channel.sourceName, host: hostOf(entry.probe.url), error: entry.probe.error })),
    });
  }
  const sorted = rankProbes(probes);
  const ok = sorted.filter((entry) => entry.probe.ok);
  const failed = sorted.filter((entry) => !entry.probe.ok);

  // Best first, but never two copies from the same server in a row: when a
  // server chokes, the next try has to be somewhere else.
  // Spanish narration first: for this family it outweighs a few seconds of
  // delay or a step of resolution. Within each language, the probe's rank.
  const spanishFirst = [...ok].sort(
    (a, b) => Number(languageOf(b.candidate, b.probe) === "es") - Number(languageOf(a.candidate, a.probe) === "es"),
  );
  const playSources: PlaySource[] = diversify(
    spanishFirst.map(({ candidate, probe }) => toPlaySource(candidate, probe)),
    (source) => source.host,
  );
  // Copies still answering when the grace ran out used to vanish, even when
  // they were the only ones on another server. They go last, unverified: the
  // player only reaches them after every checked copy failed, and a dead one
  // fails its manifest in about a second.
  if (playSources.length > 0) {
    for (const candidate of first.pending) {
      playSources.push(
        toPlaySource(candidate, {
          url: candidate.url,
          ok: false,
          kind: "hls",
          score: 0,
          ttfbMs: 0,
          edgeAgeS: null,
          edgeTrust: "none",
          edgeRawS: null,
          targetDuration: null,
          live: true,
          height: null,
          bitrate: null,
          error: "Sin verificar: tardó en responder",
          checkedAt: Date.now(),
        }),
      );
    }
  }
  // Rejected HTML, gates and unsupported media are not playable fallbacks.
  // Reanalysis can probe a recovered origin again without feeding it to Hls.js.

  if (playSources.length === 0) notes.push(rejectionNote(failed.map((entry) => entry.probe)));

  const dispersion = edgeDispersionNote(playSources);
  if (dispersion) notes.push(dispersion);

  return {
    channel,
    sources: playSources,
    failed: failed.length,
    checkedAt: Date.now(),
    notes,
  };
}

function languageOf(candidate: Candidate, probe: ProbeResult): Lang | null {
  if (candidate.lang) return candidate.lang;
  const audio = probe.audioLangs ?? [];
  return audio.includes("es") ? "es" : audio[0] ?? null;
}

/**
 * Why this copy sits where it does, in the viewer's words: what the ranking
 * looked at (language, delay, resolution, answer time), not a score.
 */
function rankReason(lang: Lang | null, probe: ProbeResult): string {
  if (!probe.ok) return "Sin verificar";
  const parts: string[] = [];
  if (lang === "es") parts.push("Español");
  if ((probe.edgeTrust === "measured" || probe.edgeTrust === "extrapolated") && probe.edgeAgeS !== null) {
    parts.push(`${Math.round(probe.edgeAgeS)} s del vivo`);
  }
  if (probe.height) parts.push(`${probe.height}p`);
  if (probe.ttfbMs > 0) parts.push(probe.ttfbMs < 400 ? "responde rápido" : `responde en ${(probe.ttfbMs / 1000).toFixed(1)} s`);
  return parts.join(" · ");
}

function toPlaySource(candidate: Candidate, probe: ProbeResult): PlaySource {
  const lang = languageOf(candidate, probe);
  const targetHeight = probe.height && probe.height >= 720
    ? 720
    : probe.height && probe.height > 0
      ? 480
      : candidate.relayHeight ?? 720;
  return {
    id: `${candidate.channel.id}:${probe.url.slice(-24)}`,
    label: `${candidate.relay ? `${candidate.label} · relay` : candidate.label}${lang ? ` · ${LANG_NAME[lang]}` : ""}`,
    url: candidate.relay
      ? signRelayUrl(probe.url, {
          headers: candidate.headers,
          referer: candidate.referer,
          sourceId: candidate.channel.sourceId,
          height: targetHeight,
        })
      : signStreamUrl(probe.url, {
          headers: candidate.headers,
          referer: candidate.referer,
          sourceId: candidate.channel.sourceId,
          kind: "live",
          addon: candidate.addon,
        }),
    kind: probe.kind === "mp4" ? "mp4" : "hls",
    score: probe.score,
    ttfbMs: probe.ttfbMs,
    edgeAgeS: probe.edgeAgeS,
    edgeTrust: probe.edgeTrust,
    targetDuration: probe.targetDuration,
    height: probe.height,
    note: [
      candidate.relay ? "Re-encode local: suma su propio delay" : null,
      candidate.relayBlocked
        ? "La fuente pedía re-encode y este servidor no lo hace: se sirve la señal original"
        : null,
      probe.edgeTrust === "implausible"
        ? "El origen informa un reloj imposible; su delay no se puede verificar"
        : null,
      probe.error,
    ]
      .filter(Boolean)
      .join(" · ") || undefined,
    proxied: true,
    relayed: candidate.relay === true,
    headers: candidate.headers,
    host: hostOf(probe.url),
    lang,
    reason: rankReason(lang, probe),
  };
}

/**
 * Explains why nothing played. "Ninguna fuente respondió" was accurate and
 * useless: in practice the addon answers a scheduled-but-unavailable match
 * with a placeholder like a Google page or its own /health endpoint, and the
 * probe rejects it. Saying which of those happened is the difference between
 * "esperá y reintentá" and "este partido no tiene señal todavía".
 */
function rejectionNote(probes: ProbeResult[]): string {
  if (probes.length === 0) return "La fuente no ofreció ninguna señal para este partido";
  const gates = probes.filter((probe) => probe.gate || probe.error?.includes("html")).length;
  const unsupported = probes.filter((probe) => probe.kind === "ts" || probe.error?.includes("Formato")).length;
  const dead = probes.filter((probe) => probe.error?.includes("respondió") || probe.error?.includes("Timeout")).length;
  if (gates === probes.length) {
    return "La fuente devolvió una página web en lugar de una señal: este partido todavía no tiene transmisión";
  }
  if (gates + unsupported === probes.length) {
    return `La fuente devolvió ${probes.length} entrada(s) que no son video reproducible: es agenda, no señal`;
  }
  if (dead > 0) {
    return `${dead} de ${probes.length} fuente(s) no respondieron. Puede ser momentáneo: probá de nuevo en unos segundos`;
  }
  return `Se descartaron ${probes.length} fuente(s) por no ser video válido`;
}

/**
 * Four sources carrying the same match reported PROGRAM-DATE-TIME values up to
 * 33 seconds apart, so at most one of them can be right. When the readings
 * disagree that badly they cannot be compared against each other, and saying so
 * is more useful than ranking by a number that is mostly noise.
 */
const EDGE_DISPERSION_WARN_S = 10;

function edgeDispersionNote(sources: PlaySource[]): string | null {
  const ages = sources
    .filter((source) => source.edgeTrust === "measured" || source.edgeTrust === "extrapolated")
    .map((source) => source.edgeAgeS)
    .filter((age): age is number => age !== null);
  if (ages.length < 2) return null;
  const spread = Math.max(...ages) - Math.min(...ages);
  if (spread < EDGE_DISPERSION_WARN_S) return null;
  return `Las fuentes informan delays que difieren en ${Math.round(spread)} s: los relojes de origen no coinciden y el delay mostrado es aproximado`;
}
