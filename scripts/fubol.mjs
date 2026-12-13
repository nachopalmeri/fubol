#!/usr/bin/env node
/**
 * fubol — una sola puerta para operar Fubol desde la terminal.
 *
 * Antes había ~25 scripts sueltos, los logs en otra CLI y el estado de las
 * fuentes en el panel web: diagnosticar "se traba el partido" pedía saber
 * qué existía y cómo se llamaba. Ahora:
 *
 *   node scripts/fubol.mjs                 menú interactivo (historial, atajos)
 *   node scripts/fubol.mjs status          producción, catálogo y partidos con señal
 *   node scripts/fubol.mjs qoe [24h]       calidad real de reproducción (p50/p95/p99)
 *   node scripts/fubol.mjs live <texto>    buscar partido/canal; --probe mide sus copias
 *   node scripts/fubol.mjs logs [1h] [-e]  logs legibles; -e solo errores; texto filtra
 *   node scripts/fubol.mjs sources [pause|resume <id|nombre>]
 *   node scripts/fubol.mjs doctor          chequeo completo (scripts/doctor.mjs)
 *   node scripts/fubol.mjs scripts         qué otros scripts hay y para qué sirven
 *
 * Cada comando tiene un atajo de una letra (s, q, l, g, f, d). `--json` en
 * status, qoe y live devuelve datos crudos para otra herramienta.
 */
import { exec, spawn } from "node:child_process";
import { readFileSync, readdirSync, appendFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { APP_URL, adminSession, openAccess } from "./lib/admin.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const HISTORY = join(homedir(), ".fubol_history");
const color = !process.env.NO_COLOR && process.stdout.isTTY;
const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : String(text));
const dim = paint("2"), bold = paint("1"), green = paint("32"), red = paint("31"), yellow = paint("33"), cyan = paint("36");
const JSON_OUT = process.argv.includes("--json");

/* ------------------------------- helpers ------------------------------- */
async function get(path, { cookie, timeoutMs = 30_000 } = {}) {
  const started = Date.now();
  try {
    const res = await fetch(`${APP_URL}${path}`, { headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    return { status: res.status, ms: Date.now() - started, body };
  } catch (error) {
    return { status: 0, ms: Date.now() - started, body: null, error: String(error?.message ?? error) };
  }
}

/** Runs the Vercel CLI; stdout and stderr together (`ls` prints its table on stderr). */
function vercel(args, timeoutMs = 120_000) {
  const quoted = ["npx", "vercel", ...args].map((a) => (/^[\w./:=-]+$/.test(a) ? a : `"${a.replace(/"/g, "")}"`)).join(" ");
  return new Promise((resolve) => {
    exec(quoted, { cwd: ROOT, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve(`${stdout ?? ""}\n${stderr ?? ""}`),
    );
  });
}

function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}
const fmtMs = (ms) => (ms === null || ms === undefined ? "–" : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);
const pad = (text, n) => String(text ?? "").slice(0, n).padEnd(n);
const norm = (text) => String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const statusDot = (code) => (code >= 200 && code < 300 ? green("●") : code === 0 ? red("●") : yellow("●"));

/** Log lines of the app (JSON from lib/logger) inside Vercel's JSONL. */
async function appLogs({ since = "1h", query, level, limit = 1000 } = {}) {
  const args = ["logs", "--environment", "production", "--since", since, "--json", "--expand", "--limit", String(limit)];
  if (query) args.push("--query", query);
  if (level) args.push("--level", level);
  const out = await vercel(args);
  const lines = [];
  for (const row of out.split("\n")) {
    if (!row.startsWith("{")) continue;
    let entry;
    try { entry = JSON.parse(row); } catch { continue; }
    for (const log of entry.logs ?? [{ level: entry.level, message: entry.message }]) {
      let data = null;
      try { data = JSON.parse(log.message); } catch { data = { msg: log.message }; }
      lines.push({ at: entry.timestamp, path: entry.requestPath, status: entry.responseStatusCode, level: log.level, ...data });
    }
  }
  return lines;
}

/* ------------------------------- commands ------------------------------ */
async function status() {
  const [health, events, channels, deploys] = await Promise.all([
    get("/api/health"),
    get("/api/live/events?channels=1", { timeoutMs: 60_000 }),
    get("/api/live/channels?limit=1000", { timeoutMs: 60_000 }),
    vercel(["ls", "fubol"], 60_000),
  ]);
  const fixtures = events.body?.fixtures ?? events.body?.events ?? [];
  const live = fixtures.filter((f) => /in|live/i.test(f.status ?? ""));
  const withSignal = live.filter((f) => (f.channels ?? []).length > 0);
  const prod = deploys.split("\n").find((line) => line.includes("Production")) ?? "";
  const data = {
    app: APP_URL,
    health: { status: health.status, ms: health.ms },
    channels: { status: channels.status, count: channels.body?.channels?.length ?? 0, ms: channels.ms },
    live: { status: events.status, live: live.length, withSignal: withSignal.length, ms: events.ms },
    deploy: prod.trim().split(/\s{2,}/).slice(0, 5).join(" · "),
  };
  if (JSON_OUT) return console.log(JSON.stringify(data, null, 2));
  console.log(bold(`Fubol · ${APP_URL}`));
  console.log(`${statusDot(health.status)} salud        ${health.status} en ${fmtMs(health.ms)}`);
  console.log(`${statusDot(channels.status)} catálogo     ${data.channels.count} canales en ${fmtMs(channels.ms)}`);
  console.log(`${statusDot(events.status)} en vivo      ${live.length} partidos jugándose, ${withSignal.length} con señal`);
  for (const f of withSignal.slice(0, 8)) console.log(dim(`   ${pad(f.name ?? f.title, 44)} ${f.channels.length} canal(es) · ${f.channels[0].id}`));
  console.log(`${dim("●")} deploy       ${data.deploy || dim("sin datos de vercel ls")}`);
}

async function qoe(since = "24h") {
  const lines = (await appLogs({ since, query: "live_qoe", limit: 2000 })).filter((l) => l.msg === "live_qoe" && (l.reason || l.startupMs !== null));
  const started = lines.filter((l) => l.startupMs !== null);
  const watched = started.filter((l) => (l.watchedMs ?? 0) >= 60_000);
  const totals = watched.reduce((acc, l) => ({ ms: acc.ms + l.watchedMs, stalls: acc.stalls + l.stalls, stallMs: acc.stallMs + l.stallMs }), { ms: 0, stalls: 0, stallMs: 0 });
  const byHost = new Map();
  for (const l of lines) {
    const h = byHost.get(l.host ?? "?") ?? { copies: 0, ok: 0, stalls: 0, watchedMs: 0, startups: [] };
    h.copies += 1;
    if (l.startupMs !== null) { h.ok += 1; h.startups.push(l.startupMs); }
    h.stalls += l.stalls ?? 0;
    h.watchedMs += l.watchedMs ?? 0;
    byHost.set(l.host ?? "?", h);
  }
  const data = {
    since,
    copies: lines.length,
    startSuccessPct: lines.length ? Math.round((started.length / lines.length) * 1000) / 10 : null,
    startupMs: { p50: percentile(started.map((l) => l.startupMs), 50), p95: percentile(started.map((l) => l.startupMs), 95), p99: percentile(started.map((l) => l.startupMs), 99) },
    stallsPerHour: totals.ms ? Math.round((totals.stalls / totals.ms) * 3_600_000 * 10) / 10 : null,
    rebufferPct: totals.ms ? Math.round((totals.stallMs / totals.ms) * 1000) / 10 : null,
    stallMsP95: percentile(watched.map((l) => l.stallMs), 95),
    switchedAway: lines.filter((l) => l.reason && l.reason !== "leave").length,
    reasons: Object.entries(lines.reduce((acc, l) => ({ ...acc, [l.reason ?? "?"]: (acc[l.reason ?? "?"] ?? 0) + 1 }), {})),
    hosts: [...byHost.entries()].map(([host, h]) => ({ host, copies: h.copies, startOkPct: Math.round((h.ok / h.copies) * 100), stallsPerHour: h.watchedMs >= 60_000 ? Math.round((h.stalls / h.watchedMs) * 36_000_000) / 10 : null, startupP50: percentile(h.startups, 50) })),
  };
  if (JSON_OUT) return console.log(JSON.stringify(data, null, 2));
  console.log(bold(`Calidad de reproducción en vivo · últimas ${since}`) + dim(`  (${lines.length} copias vistas)`));
  if (!lines.length) return console.log(dim("Sin muestras todavía: cada copia vista manda una línea al cerrar o al cambiar."));
  console.log(`arranque     p50 ${fmtMs(data.startupMs.p50)} · p95 ${fmtMs(data.startupMs.p95)} · p99 ${fmtMs(data.startupMs.p99)}`);
  console.log(`éxito        ${data.startSuccessPct} % de las copias mostraron imagen`);
  console.log(`cortes       ${data.stallsPerHour ?? "–"} por hora · ${data.rebufferPct ?? "–"} % del tiempo esperando ${dim("(copias vistas ≥ 1 min)")}`);
  console.log(`cambios      ${data.switchedAway} copias abandonadas`);
  for (const [reason, n] of data.reasons) console.log(dim(`   ${pad(n, 4)} ${reason}`));
  console.log(bold("\nservidor                         copias  arranca  cortes/h  arranque p50"));
  for (const h of data.hosts.sort((a, b) => b.copies - a.copies)) {
    const bad = h.startOkPct < 70 || (h.stallsPerHour ?? 0) > 20;
    console.log(`${(bad ? red : green)("●")} ${pad(h.host, 31)} ${pad(h.copies, 7)} ${pad(h.startOkPct + " %", 8)} ${pad(h.stallsPerHour ?? "–", 9)} ${fmtMs(h.startupP50)}`);
  }
}

async function live(words) {
  const probe = words.includes("--probe");
  const text = norm(words.filter((w) => !w.startsWith("--")).join(" "));
  const [events, channels] = await Promise.all([get("/api/live/events?channels=1", { timeoutMs: 60_000 }), get("/api/live/channels?limit=1000", { timeoutMs: 60_000 })]);
  const fixtures = (events.body?.fixtures ?? events.body?.events ?? []).filter((f) => !text || norm(f.name ?? f.title).includes(text));
  const chans = (channels.body?.channels ?? []).filter((c) => text && norm(c.name).includes(text));
  if (JSON_OUT && !probe) return console.log(JSON.stringify({ fixtures, channels: chans }, null, 2));
  console.log(bold(`Partidos${text ? ` con "${text}"` : ""}`));
  for (const f of fixtures.slice(0, 15)) {
    const n = (f.channels ?? []).length;
    console.log(`${n ? green("●") : dim("○")} ${pad(f.status ?? "", 10)} ${pad(f.name ?? f.title, 46)} ${n ? `${n} canal(es) · ${f.channels[0].id}` : dim("sin señal")}`);
  }
  if (chans.length) {
    console.log(bold("\nCanales"));
    for (const c of chans.slice(0, 15)) console.log(`  ${pad(c.id, 18)} ${pad(c.name, 44)} ${dim(c.group ?? "")}`);
  }
  if (!probe) return;
  const target = fixtures.find((f) => (f.channels ?? []).length)?.channels[0].id ?? chans[0]?.id;
  if (!target) return console.log(yellow("\nNada para medir."));
  const cookie = await openAccess().catch(() => null);
  const session = await get(`/api/live/session?channel=${encodeURIComponent(target)}`, { cookie: cookie ?? undefined, timeoutMs: 90_000 });
  if (JSON_OUT) return console.log(JSON.stringify(session.body, null, 2));
  console.log(bold(`\nCopias de ${target}`) + dim(` · armado en ${fmtMs(session.ms)} · HTTP ${session.status}`));
  if (!session.body?.sources) return console.log(red(session.body?.error ?? session.error ?? "sin respuesta"));
  const hosts = new Set(session.body.sources.map((s) => s.host));
  console.log(dim(`${session.body.sources.length} copias en ${hosts.size} servidor(es) distinto(s) · ${session.body.failed} descartadas`));
  for (const s of session.body.sources) {
    console.log(`  ${pad(s.score, 4)} ${pad(s.host ?? "?", 26)} ttfb ${pad(fmtMs(s.ttfbMs), 8)} borde ${pad(s.edgeAgeS ?? "?", 5)} seg ${pad(s.targetDuration ?? "?", 3)} ${pad(s.height ? s.height + "p" : "", 6)} ${s.lang ? (s.lang === "es" ? green("español") : s.lang) : dim("idioma ?")}`);
  }
  if (hosts.size < 2) console.log(yellow("  ⚠ sin redundancia real: todas las copias dependen del mismo servidor"));
  for (const note of session.body.notes ?? []) console.log(dim(`  · ${note}`));
}

async function logs(words) {
  const errorsOnly = words.includes("-e") || words.includes("--errors");
  const since = words.find((w) => /^\d+[smhd]$/.test(w)) ?? "1h";
  const text = norm(words.filter((w) => !w.startsWith("-") && !/^\d+[smhd]$/.test(w)).join(" "));
  const raw = words.filter((w) => !w.startsWith("-") && !/^\d+[smhd]$/.test(w)).join(" ");
  // The text goes to Vercel's own search first, so old matches are not cut by the limit.
  const lines = (await appLogs({ since, query: raw || undefined, level: errorsOnly ? "error" : undefined, limit: 500 }))
    .filter((l) => l.msg !== "fubol_boot" && l.msg !== "request")
    .filter((l) => !text || norm(JSON.stringify(l)).includes(text));
  if (!lines.length) return console.log(dim(`Nada en ${since}${text ? ` con "${text}"` : ""}.`));
  for (const l of lines.slice(-80)) {
    const when = new Date(l.at).toLocaleTimeString("es-AR", { hour12: false });
    const tone = l.level === "error" ? red : l.level === "warning" || l.level === "warn" ? yellow : (x) => x;
    const rest = Object.entries(l).filter(([k]) => !["at", "path", "status", "level", "msg", "ts"].includes(k)).map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`).join(" ");
    console.log(`${dim(when)} ${tone(pad(l.msg, 28))} ${dim(pad(l.path ?? "", 22))} ${rest.slice(0, 140)}`);
  }
  console.log(dim(`${lines.length} línea(s) · ${since}${errorsOnly ? " · solo errores" : ""}`));
}

async function sources(words) {
  const [action, ...rest] = words;
  const cookie = await adminSession();
  const list = (await get("/api/admin/sources", { cookie })).body?.sources ?? [];
  if (action === "pause" || action === "resume") {
    const needle = norm(rest.join(" "));
    const hit = list.filter((s) => s.id === needle || norm(s.name).includes(needle));
    if (hit.length !== 1) return console.log(yellow(hit.length ? `Coinciden ${hit.length}: sé más específico.` : "Ninguna fuente coincide."));
    const res = await fetch(`${APP_URL}/api/admin/sources/${hit[0].id}`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ enabled: action === "resume" }),
    });
    return console.log(`${res.ok ? green("✓") : red("✗")} ${hit[0].name} ${action === "resume" ? "activada" : "pausada"} (HTTP ${res.status})`);
  }
  for (const s of list) console.log(`${s.enabled ? green("●") : dim("○")} ${pad(s.id, 14)} ${pad(s.kind, 7)} ${pad(s.name, 44)} ${dim(s.enabled ? "" : "pausada")}`);
  console.log(dim(`${list.length} fuentes · fubol sources pause|resume <id o nombre>`));
}

function run(script, args = []) {
  return new Promise((resolve) => spawn(process.execPath, [join(HERE, script), ...args], { stdio: "inherit" }).on("exit", resolve));
}

function listScripts() {
  for (const file of readdirSync(HERE).filter((f) => /\.(mjs|ps1|sh)$/.test(f) && f !== "fubol.mjs").sort()) {
    const head = readFileSync(join(HERE, file), "utf8").split("\n").slice(0, 12);
    const line = head.map((l) => l.replace(/^\s*(\/\*\*|\*|#|\/\/)\s?/, "").trim()).find((l) => l && !l.startsWith("!") && !l.startsWith("/") && !/^<#|^#>/.test(l)) ?? "";
    console.log(`  ${cyan(pad(file, 30))} ${line.slice(0, 90)}`);
  }
}

const COMMANDS = {
  status: { key: "s", help: "producción, catálogo y partidos con señal", run: () => status() },
  qoe: { key: "q", help: "calidad real de reproducción: arranque, cortes, por servidor", run: (w) => qoe(w.find((x) => /^\d+[smhd]$/.test(x)) ?? "24h") },
  live: { key: "l", help: "buscar partido o canal · --probe mide sus copias", run: (w) => live(w) },
  logs: { key: "g", help: "logs legibles · 1h/24h · -e errores · texto filtra", run: (w) => logs(w) },
  sources: { key: "f", help: "fuentes en vivo · pause|resume <id o nombre>", run: (w) => sources(w) },
  doctor: { key: "d", help: "chequeo completo de addons, subtítulos y canales", run: (w) => run("doctor.mjs", w) },
  scripts: { key: "x", help: "los otros scripts y para qué sirve cada uno", run: () => listScripts() },
};

function resolve(word) {
  if (!word) return null;
  const w = norm(word);
  return Object.entries(COMMANDS).find(([name, c]) => name === w || c.key === w) ?? Object.entries(COMMANDS).find(([name]) => name.startsWith(w)) ?? null;
}

function help() {
  console.log(bold("fubol") + dim(" · comando o atajo, Tab completa, ↑ historial, salir para terminar"));
  for (const [name, c] of Object.entries(COMMANDS)) console.log(`  ${cyan(c.key)}  ${pad(name, 9)} ${dim(c.help)}`);
}

async function execute(words) {
  const hit = resolve(words[0]);
  if (!hit) return help();
  const started = Date.now();
  await hit[1].run(words.slice(1));
  if (!JSON_OUT) console.log(dim(`(${fmtMs(Date.now() - started)})`));
}

async function repl() {
  help();
  const history = existsSync(HISTORY) ? readFileSync(HISTORY, "utf8").split("\n").filter(Boolean).reverse().slice(0, 200) : [];
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    history,
    historySize: 200,
    prompt: cyan("fubol › "),
    completer: (line) => {
      const names = Object.keys(COMMANDS).filter((n) => n.startsWith(line.trim()));
      return [names.length ? names : Object.keys(COMMANDS), line];
    },
  });
  rl.prompt();
  for await (const line of rl) {
    const words = line.trim().split(/\s+/).filter(Boolean);
    if (["salir", "exit", "quit"].includes(words[0])) break;
    if (words.length) {
      try { appendFileSync(HISTORY, line.trim() + "\n"); } catch { /* history is optional */ }
      try { await execute(words); } catch (error) { console.log(red(String(error?.message ?? error))); }
    }
    rl.prompt();
  }
  rl.close();
}

const args = process.argv.slice(2).filter((a) => a !== "--json");
if (args.length === 0 && process.stdin.isTTY) await repl();
else await execute(args);
