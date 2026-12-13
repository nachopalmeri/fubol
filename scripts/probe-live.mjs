#!/usr/bin/env node
/**
 * Prueba si los canales en vivo REPRODUCEN, no solo si aparecen en la lista.
 *
 * Para una muestra de canales de cada fuente pide la sesión como el
 * reproductor, baja el .m3u8 firmado (y la variante si es un master) y el
 * primer segmento. Un canal anda si llegan bytes de video.
 *
 *   node scripts/probe-live.mjs              # 2 canales por fuente
 *   node scripts/probe-live.mjs --per 4      # más muestra
 *   node scripts/probe-live.mjs --json
 *   node scripts/probe-live.mjs --link https://…/f/CODIGO   # como la familia, sin contraseña
 *   node scripts/probe-live.mjs --match "river|central"      # solo canales cuyo nombre coincide
 *
 * No imprime URLs firmadas ni credenciales. Respeta el límite de la API
 * (30 sesiones por minuto) con una pausa entre pedidos.
 */
import { adminSession, linkSession, APP_URL as DEFAULT_APP_URL } from "./lib/admin.mjs";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const PER_SOURCE = Math.max(1, Number(arg("per", "2")) || 2);
const AS_JSON = process.argv.includes("--json");
const LINK = arg("link", process.env.FUBOL_LINK_URL ?? "");
const MATCH = arg("match", "");
const APP_URL = LINK ? new URL(LINK).origin : DEFAULT_APP_URL;
const PAUSE_MS = 2500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchText(cookie, url, timeoutMs = 20_000) {
  const res = await fetch(new URL(url, APP_URL), { headers: { cookie }, signal: AbortSignal.timeout(timeoutMs) });
  return { status: res.status, text: res.ok ? await res.text() : "" };
}

/** First non-comment line after a tag, resolved against the playlist URL. */
function firstUri(playlist, baseUrl, afterTag) {
  const lines = playlist.split(/\r?\n/).map((line) => line.trim());
  for (let i = 0; i < lines.length; i += 1) {
    if (afterTag && !lines[i].startsWith(afterTag)) continue;
    for (let j = afterTag ? i + 1 : i; j < lines.length; j += 1) {
      if (lines[j] && !lines[j].startsWith("#")) return new URL(lines[j], new URL(baseUrl, APP_URL)).toString();
    }
  }
  return null;
}

async function playable(cookie, source) {
  const started = Date.now();
  if (source.kind === "mp4") {
    const res = await fetch(new URL(source.url, APP_URL), {
      headers: { cookie, range: "bytes=0-65535" },
      signal: AbortSignal.timeout(20_000),
    });
    const bytes = res.ok ? (await res.arrayBuffer()).byteLength : 0;
    return { ok: bytes > 1000, why: bytes > 1000 ? "mp4" : `mp4 ${res.status}`, ms: Date.now() - started };
  }
  let { status, text } = await fetchText(cookie, source.url);
  if (!text.includes("#EXTM3U")) return { ok: false, why: `playlist ${status}`, ms: Date.now() - started };
  let mediaUrl = source.url;
  if (text.includes("#EXT-X-STREAM-INF")) {
    const variant = firstUri(text, source.url, "#EXT-X-STREAM-INF");
    if (!variant) return { ok: false, why: "master sin variantes", ms: Date.now() - started };
    ({ status, text } = await fetchText(cookie, variant));
    if (!text.includes("#EXTM3U")) return { ok: false, why: `variante ${status}`, ms: Date.now() - started };
    mediaUrl = variant;
  }
  const segment = firstUri(text, mediaUrl, "#EXTINF");
  if (!segment) return { ok: false, why: "playlist sin segmentos", ms: Date.now() - started };
  const res = await fetch(segment, { headers: { cookie }, signal: AbortSignal.timeout(25_000) });
  const bytes = res.ok ? (await res.arrayBuffer()).byteLength : 0;
  return { ok: bytes > 1000, why: bytes > 1000 ? `${Math.round(bytes / 1024)} KB` : `segmento ${res.status}`, ms: Date.now() - started };
}

const { cookie } = LINK ? await linkSession(LINK) : await adminSession();
const list = await fetchText(cookie, "/api/live/channels?limit=1500", 60_000);
const channels = JSON.parse(list.text || "{}").channels ?? [];
const bySource = new Map();
const wanted = MATCH ? new RegExp(MATCH, "i") : null;
for (const channel of channels) {
  if (wanted && !wanted.test(`${channel.name} ${channel.group ?? ""}`)) continue;
  const group = bySource.get(channel.sourceName) ?? [];
  if (group.length < PER_SOURCE) group.push(channel);
  bySource.set(channel.sourceName, group);
}

const results = [];
for (const [sourceName, sample] of bySource) {
  for (const channel of sample) {
    const row = { source: sourceName, channel: channel.name, ok: false, why: "", ms: 0, relayed: false };
    try {
      const session = await fetchText(cookie, `/api/live/session?channel=${encodeURIComponent(channel.id)}`, 60_000);
      const body = session.text ? JSON.parse(session.text) : null;
      const first = body?.sources?.[0];
      if (!first) {
        row.why = session.status === 200 ? "sin señal" : `sesión ${session.status}`;
      } else {
        row.relayed = Boolean(first.relayed);
        Object.assign(row, await playable(cookie, first));
      }
    } catch (error) {
      row.why = error?.name === "TimeoutError" ? "tardó demasiado" : String(error?.message ?? error).slice(0, 60);
    }
    results.push(row);
    if (!AS_JSON) {
      console.log(`${row.ok ? "OK " : "MAL"}  ${row.source} · ${row.channel} · ${row.why}${row.relayed ? " (relay)" : ""} · ${(row.ms / 1000).toFixed(1)} s`);
    }
    await sleep(PAUSE_MS);
  }
}

const ok = results.filter((row) => row.ok).length;
if (AS_JSON) {
  console.log(JSON.stringify({ app: APP_URL, ok, total: results.length, results }, null, 2));
} else {
  console.log(`\n${APP_URL}: ${ok}/${results.length} canales de prueba reproducen.`);
}
process.exit(ok === results.length ? 0 : 1);
