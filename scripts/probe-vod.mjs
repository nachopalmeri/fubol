#!/usr/bin/env node
/**
 * Prueba si películas y series REPRODUCEN, no solo si aparecen fuentes.
 *
 * Para cada título pide las fuentes como el reproductor y baja los primeros
 * bytes de cada una (o el primer segmento si es HLS). Un torrent recién
 * pedido puede tardar: el límite por fuente es generoso.
 *
 *   node scripts/probe-vod.mjs                         # Sueño de fuga + Breaking Bad 1x1
 *   node scripts/probe-vod.mjs --title movie:tt0133093
 *   node scripts/probe-vod.mjs --per 3
 *
 * No imprime URLs firmadas ni credenciales.
 */
import { adminSession, APP_URL } from "./lib/admin.mjs";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const TITLES = (arg("title", "movie:tt0111161,series:tt0903747:1:1")).split(",").map((entry) => {
  const [type, ...id] = entry.split(":");
  return { type, id: id.join(":") };
});
const PER = Math.max(1, Number(arg("per", "4")) || 4);

async function firstBytes(cookie, source) {
  const started = Date.now();
  const url = new URL(source.url, APP_URL);
  const timeout = AbortSignal.timeout(source.viaTorrent ? 70_000 : 25_000);
  if (source.kind === "hls") {
    const res = await fetch(url, { headers: { cookie }, signal: timeout });
    const text = res.ok ? await res.text() : "";
    if (!text.includes("#EXTM3U")) return { ok: false, why: `playlist ${res.status}`, ms: Date.now() - started };
    const lines = text.split(/\r?\n/).filter((line) => line && !line.startsWith("#"));
    let next = lines[0] ? new URL(lines[0], url) : null;
    if (next && text.includes("#EXT-X-STREAM-INF")) {
      const media = await (await fetch(next, { headers: { cookie }, signal: timeout })).text();
      const segment = media.split(/\r?\n/).find((line) => line && !line.startsWith("#"));
      next = segment ? new URL(segment, next) : null;
    }
    if (!next) return { ok: false, why: "sin segmentos", ms: Date.now() - started };
    const seg = await fetch(next, { headers: { cookie }, signal: timeout });
    const bytes = seg.ok ? (await seg.arrayBuffer()).byteLength : 0;
    return { ok: bytes > 1000, why: bytes > 1000 ? `HLS ${Math.round(bytes / 1024)} KB` : `segmento ${seg.status}`, ms: Date.now() - started };
  }
  const res = await fetch(url, { headers: { cookie, range: "bytes=0-262143" }, signal: timeout });
  const bytes = res.ok ? (await res.arrayBuffer()).byteLength : 0;
  return { ok: bytes > 1000, why: bytes > 1000 ? `${Math.round(bytes / 1024)} KB` : `HTTP ${res.status}`, ms: Date.now() - started };
}

const { cookie } = await adminSession();
let ok = 0;
let total = 0;
for (const title of TITLES) {
  const res = await fetch(`${APP_URL}/api/vod/streams?type=${title.type}&id=${encodeURIComponent(title.id)}`, {
    headers: { cookie },
    signal: AbortSignal.timeout(120_000),
  });
  const body = await res.json().catch(() => null);
  const sources = body?.sources ?? [];
  console.log(`\n${title.type} ${title.id}: ${sources.length} fuentes, ${body?.subtitles?.length ?? 0} subtítulos${body?.resolver ? `, resolver ${body.resolver.reachable ? "OK" : "NO responde"}` : ""}`);
  for (const source of sources.slice(0, PER)) {
    total += 1;
    let row;
    try {
      row = await firstBytes(cookie, source);
    } catch (error) {
      row = { ok: false, why: error?.name === "TimeoutError" ? "tardó demasiado" : String(error?.message ?? error).slice(0, 60), ms: 0 };
    }
    if (row.ok) ok += 1;
    const label = `${source.addonName ?? "?"} ${source.quality ?? ""} ${source.sizeLabel ?? ""}`.replace(/\s+/g, " ").trim();
    console.log(`  ${row.ok ? "OK " : "MAL"}  ${source.viaTorrent ? "torrent" : "directo"} · ${label} · ${row.why} · ${(row.ms / 1000).toFixed(1)} s`);
  }
}
console.log(`\n${APP_URL}: ${ok}/${total} fuentes de prueba reproducen.`);
process.exit(ok === total ? 0 : 1);
