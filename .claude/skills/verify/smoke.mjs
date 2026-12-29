// End-to-end smoke test for the Fubol web app. See SKILL.md.
// Usage: node .claude/skills/verify/smoke.mjs [--no-build]
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../web");
const next = path.join(web, "node_modules/next/dist/bin/next");
const port = Number(process.env.VERIFY_PORT || 3111);
const base = `http://127.0.0.1:${port}`;
const password = crypto.randomBytes(12).toString("hex");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "fubol-verify-"));

// Start from a clean slate: no FUBOL_* or VERCEL value from the caller may leak in.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^(FUBOL_|VERCEL|BLOB_|SUBSYNC_|OPENSUBTITLES_)/.test(key)),
);
Object.assign(env, {
  FUBOL_DATA_DIR: dataDir,
  FUBOL_ADMIN_PASSWORD: password,
  FUBOL_SECRET: crypto.randomBytes(32).toString("hex"),
  NEXT_TELEMETRY_DISABLED: "1",
});

let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : ` (${detail})`}`);
  if (!ok) failed += 1;
}

/** Pages and API routes each cache the state for FUBOL_STATE_TTL_MS (1 s here), so let it expire. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 1200));

async function call(route, { cookie, method = "GET", body } = {}) {
  const res = await fetch(base + route, {
    method,
    redirect: "manual",
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const setCookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { status: res.status, location: res.headers.get("location") ?? "", cookie: setCookie, text: await res.text() };
}

/**
 * Where a page sends the visitor. The app has a loading.tsx, so Next streams the page and
 * redirects with a meta refresh inside a 200, instead of a Location header.
 */
function redirectOf(res) {
  return res.location || (res.text.match(/id="__next-page-redirect"[^>]*url=([^"]+)"/)?.[1] ?? "");
}

if (!process.argv.includes("--no-build")) {
  const built = spawnSync(process.execPath, [next, "build"], { cwd: web, env, stdio: ["ignore", "ignore", "inherit"] });
  check("production build", built.status === 0);
  if (built.status !== 0) process.exit(1);
}

let log = "";
const server = spawn(process.execPath, [next, "start", "-p", String(port), "-H", "127.0.0.1"], { cwd: web, env });
server.stdout.on("data", (chunk) => (log += chunk));
server.stderr.on("data", (chunk) => (log += chunk));

try {
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready && server.exitCode === null; attempt += 1) {
    ready = await call("/api/health").then((r) => r.status === 200 && r.text.includes('"fubol"'), () => false);
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  // An exited server means something else owns the port: never test that by mistake.
  if (!ready || server.exitCode !== null) throw new Error("the server did not start");
  check("server is healthy", true);

  const home = await call("/");
  check("no session: home goes to /entrar", redirectOf(home).startsWith("/entrar"), `${home.status} ${redirectOf(home)}`);
  const anonymous = await call("/api/admin/links");
  check("no session: admin API refuses", anonymous.status === 401 || anonymous.status === 403, anonymous.status);

  const wrong = await call("/api/auth/admin", { method: "POST", body: { password: "wrong" } });
  check("wrong password is refused", wrong.status === 401 && !wrong.cookie, wrong.status);
  // One failure may start a short lockout, so give the right password a few tries.
  let login = await call("/api/auth/admin", { method: "POST", body: { password } });
  for (let attempt = 0; attempt < 5 && login.status === 429; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    login = await call("/api/auth/admin", { method: "POST", body: { password } });
  }
  check("right password opens a session", login.status === 200 && login.cookie !== "", login.status);
  const admin = login.cookie;

  for (const route of ["/", "/live", "/peliculas", "/series", "/buscar", "/aprender", "/admin"]) {
    const page = await call(route, { cookie: admin });
    check(`page ${route} renders`, page.status === 200 && page.text.includes("</html>") && !redirectOf(page), `${page.status} ${redirectOf(page)}`);
  }

  const created = await call("/api/admin/links", { cookie: admin, method: "POST", body: { label: "verify" } });
  const link = created.status === 200 ? JSON.parse(created.text).link : null;
  check("admin creates a family link", Boolean(link?.code), created.status);
  if (link) {
    await settle();
    const family = await call(`/f/${link.code}`);
    check("family link opens a session", family.status === 307 && family.cookie !== "", `${family.status} ${family.location}`);
    const familyHome = await call("/", { cookie: family.cookie });
    check("family session sees home", familyHome.status === 200 && !redirectOf(familyHome), redirectOf(familyHome));
    const denied = await call("/api/admin/links", { cookie: family.cookie });
    check("family session cannot use the admin API", denied.status === 401 || denied.status === 403, denied.status);
    await call(`/api/admin/links/${link.id}`, { cookie: admin, method: "DELETE" });
    await settle();
    const revoked = await call("/", { cookie: family.cookie });
    check("revoking ends the open session", redirectOf(revoked).startsWith("/entrar"), `${revoked.status} ${redirectOf(revoked)}`);
    check("a revoked link no longer opens", (await call(`/f/${link.code}`)).location.includes("motivo=invalido"));
  }

  const withPin = await call("/api/admin/links", { cookie: admin, method: "POST", body: { label: "pin", pin: "4821" } });
  const pinLink = withPin.status === 200 ? JSON.parse(withPin.text).link : null;
  check("PIN is never returned", Boolean(pinLink?.hasPin) && !withPin.text.includes("pinHash") && !withPin.text.includes("4821"));
  if (pinLink) {
    const viaUrl = await call(`/f/${pinLink.code}?pin=4821`);
    check("a PIN in the URL is ignored", viaUrl.location.includes("/entrar?codigo=") && !viaUrl.cookie, viaUrl.location);
  }

  const forged = await call("/api/stream?t=forged.token", { cookie: admin });
  check("a forged stream token is refused", forged.status >= 400 && forged.status < 500, forged.status);
} catch (error) {
  check("smoke test finished", false, error.message);
  console.error(log.slice(-3000));
} finally {
  server.kill();
  await new Promise((resolve) => (server.exitCode !== null || server.signalCode ? resolve() : server.once("exit", resolve)));
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
