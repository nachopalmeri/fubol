import { json, readJson, route } from "@/lib/api";
import { attachLinkSession, validateLinkAccess } from "@/lib/auth";
import { lockoutRemainingMs, noteAuthFailure, noteAuthSuccess, rateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/api";
import { normalizeCode } from "@/lib/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = route("auth_link", async (request) => {
  const ip = clientIp(request);
  if (!rateLimit(`link:${ip}`, 20, 60_000)) {
    return json({ error: "Demasiados intentos" }, { status: 429 });
  }
  const locked = lockoutRemainingMs(`link:${ip}`);
  if (locked > 0) {
    const seconds = Math.ceil(locked / 1000);
    return json(
      { error: `Demasiados intentos fallidos. Probá de nuevo en ${seconds} s.` },
      { status: 429, headers: { "retry-after": String(seconds) } },
    );
  }
  const body = await readJson<{ code?: string; pin?: string }>(request);
  if (!body.code) return json({ error: "Falta el código" }, { status: 400 });
  // Per code as well as per IP: a guesser who rotates addresses still meets
  // the same lock on the link being guessed.
  const codeKey = `linkcode:${normalizeCode(String(body.code)).slice(0, 64)}`;
  const codeLocked = lockoutRemainingMs(codeKey);
  if (codeLocked > 0) {
    const seconds = Math.ceil(codeLocked / 1000);
    return json(
      { error: `Demasiados intentos fallidos. Probá de nuevo en ${seconds} s.` },
      { status: 429, headers: { "retry-after": String(seconds) } },
    );
  }
  const result = await validateLinkAccess(body.code, body.pin ?? null);
  if (!result.ok) {
    noteAuthFailure(`link:${ip}`);
    if (result.reason === "pin") noteAuthFailure(codeKey);
    return json(
      { error: result.reason === "pin" ? "PIN incorrecto" : "Link inválido" },
      { status: result.status },
    );
  }
  noteAuthSuccess(`link:${ip}`);
  noteAuthSuccess(codeKey);
  const response = json({ ok: true });
  attachLinkSession(response, body.code, request);
  return response;
});
