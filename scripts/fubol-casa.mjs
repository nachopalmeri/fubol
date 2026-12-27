#!/usr/bin/env node
/**
 * Sirve Fubol entero desde la PC de casa y devuelve un link para compartir.
 *
 * Por qué existe: el proveedor de canales en vivo rechaza las IPs de Vercel
 * (devuelve una página web en vez de la señal), así que desde el deploy en
 * Vercel ningún canal reproduce. Desde la IP de casa abren en 1-3 s. Este
 * script levanta la app en esta PC, la publica con un túnel de Cloudflare
 * (sin cuenta) y arma el link familiar sobre esa dirección.
 *
 *   node scripts/fubol-casa.mjs              # build si hace falta, app, túnel y link
 *   node scripts/fubol-casa.mjs --rebuild    # fuerza un build nuevo
 *
 * Usa el mismo estado que producción (links, fuentes, addons) si web/.env.local
 * tiene el token de Vercel Blob. El relay (ffmpeg) queda prendido: una sola
 * conexión al origen por canal aunque miren varios, que es lo que el
 * proveedor permite (un stream activo por cuenta).
 *
 * Ctrl+C corta la app y el túnel. El link deja de andar hasta volver a correrlo
 * (el túnel rápido cambia de dirección en cada arranque).
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const WEB = path.join(ROOT, "web");
const PORT = Number(process.env.FUBOL_PORT ?? 3001);
const LOCAL = `http://localhost:${PORT}`;
const CLOUDFLARED = path.join(ROOT, "tools", "cloudflared.exe");
const LINK_LABEL = process.env.FUBOL_LINK_LABEL ?? "Familia (desde casa)";

const say = (...parts) => console.log("·", ...parts);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const children = [];

function stopAll() {
  for (const child of children) {
    try {
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      else child.kill("SIGTERM");
    } catch {
      // already gone
    }
  }
}
process.on("SIGINT", () => {
  say("cortando la app y el túnel…");
  stopAll();
  process.exit(0);
});

function adminPassword() {
  const fromEnv = process.env.FUBOL_ADMIN_PASSWORD?.trim();
  if (fromEnv) return fromEnv;
  try {
    return fs.readFileSync(path.join(ROOT, ".secrets", "admin.password"), "utf8").trim();
  } catch {
    return "";
  }
}

async function up(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(5000) });
      if (res.ok) return true;
    } catch {
      // not yet
    }
    await sleep(1500);
  }
  return false;
}

// 1. Túnel primero: la app necesita saber su dirección pública para los
//    redirects del link.
if (!fs.existsSync(CLOUDFLARED)) {
  console.error(`No encuentro ${CLOUDFLARED}.`);
  process.exit(1);
}
say("abriendo el túnel…");
const tunnel = spawn(CLOUDFLARED, ["tunnel", "--no-autoupdate", "--url", LOCAL], { stdio: ["ignore", "pipe", "pipe"] });
children.push(tunnel);
const publicUrl = await new Promise((resolve) => {
  const timer = setTimeout(() => resolve(null), 60_000);
  const onData = (chunk) => {
    const hit = String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (hit) {
      clearTimeout(timer);
      resolve(hit[0]);
    }
  };
  tunnel.stdout.on("data", onData);
  tunnel.stderr.on("data", onData);
  tunnel.on("exit", () => resolve(null));
});
if (!publicUrl) {
  console.error("El túnel no dio dirección en 60 s. Revisá la conexión y probá de nuevo.");
  stopAll();
  process.exit(1);
}
say("dirección pública:", publicUrl);

// 2. Build si no hay uno (o si se pide).
const hasBuild = fs.existsSync(path.join(WEB, ".next", "BUILD_ID"));
if (!hasBuild || process.argv.includes("--rebuild")) {
  say("compilando la app (1-3 min)…");
  const build = spawnSync("npm", ["run", "build"], { cwd: WEB, stdio: "inherit", shell: true });
  if (build.status !== 0) {
    console.error("El build falló; no puedo levantar la app.");
    stopAll();
    process.exit(1);
  }
}

// 3. La app, con relay y la dirección pública. Por ahora sin contraseñas:
// cualquiera con la dirección entra. `--con-clave` vuelve a pedirlas.
const open = !process.argv.includes("--con-clave");
const password = adminPassword();
say("levantando la app en esta PC…");
const app = spawn("npm", ["run", "start"], {
  cwd: WEB,
  shell: true,
  stdio: ["ignore", "inherit", "inherit"],
  env: {
    ...process.env,
    FUBOL_BASE_URL: publicUrl,
    FUBOL_TRUST_PROXY: "1",
    FUBOL_RELAY: "1",
    ...(password ? { FUBOL_ADMIN_PASSWORD: password } : {}),
    ...(open ? { FUBOL_OPEN_ACCESS: "1" } : {}),
  },
});
children.push(app);
if (!(await up(LOCAL, 90_000))) {
  console.error("La app no respondió en 90 s.");
  stopAll();
  process.exit(1);
}
if (!(await up(publicUrl, 60_000))) {
  console.error("La app anda en esta PC pero el túnel no la alcanza todavía. Esperá un minuto y abrí la dirección.");
}

// 4. Link familiar: reusa uno activo con la misma etiqueta o crea uno.
let shareUrl = open ? publicUrl : null;
if (!open && password) {
  const login = await fetch(`${LOCAL}/api/auth/admin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  const cookie = (login.headers.getSetCookie?.() ?? []).map((entry) => entry.split(";")[0]).join("; ");
  if (login.ok) {
    const list = await (await fetch(`${LOCAL}/api/admin/links`, { headers: { cookie } })).json().catch(() => ({}));
    const now = Date.now();
    let link = (list.links ?? []).find(
      (item) => item.label === LINK_LABEL && !item.revokedAt && !item.hasPin && (!item.expiresAt || item.expiresAt > now),
    );
    if (!link) {
      const created = await fetch(`${LOCAL}/api/admin/links`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ label: LINK_LABEL, permissions: ["live", "vod"], expiresInDays: 30 }),
      });
      link = (await created.json().catch(() => ({}))).link;
    }
    if (link?.code) shareUrl = `${publicUrl}/f/${link.code}`;
  } else {
    say("no pude entrar al panel local para armar el link; crealo desde", `${publicUrl}/admin`);
  }
}

console.log("");
if (shareUrl) {
  console.log(open ? "  Dirección para compartir (sin contraseñas):" : "  Link para compartir (sin contraseña ni PIN):");
  console.log(`  ${shareUrl}`);
  if (process.platform === "win32") spawnSync("clip", { input: shareUrl, shell: true });
  console.log("  (copiado al portapapeles)");
} else {
  console.log(`  App publicada en ${publicUrl}`);
}
console.log("");
console.log("  Dejá esta ventana abierta mientras miren. Ctrl+C para cortar.");
console.log("");

app.on("exit", (code) => {
  console.error(`La app se cerró (código ${code}).`);
  stopAll();
  process.exit(1);
});
tunnel.on("exit", () => {
  console.error("El túnel se cortó: el link dejó de andar. Volvé a correr este script.");
  stopAll();
  process.exit(1);
});
