import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextResponse } from "next/server";
import { safeEqualStr, signToken, verifyToken, verifyPin } from "./crypto";
import { env, getAdminPassword } from "./env";
import { getShareLink, linkIsActive, touchShareLink, type Permission } from "./links";

export const SESSION_COOKIE = "fubol_session";
const ADMIN_TTL = 12 * 3600_000;
const LINK_TTL = 30 * 86_400_000;

export type Session =
  | { role: "admin"; open?: true }
  | { role: "link"; code: string; linkId: number; label: string; permissions: Permission[] };

interface AdminPayload extends Record<string, unknown> {
  r: "a";
}

interface LinkPayload extends Record<string, unknown> {
  r: "l";
  c: string;
}

export async function getSession(): Promise<Session | null> {
  const store = await cookies();
  const raw = store.get(SESSION_COOKIE)?.value;
  const payload = verifyToken<AdminPayload | LinkPayload>(raw);
  const fallback: Session | null = env.openAccess ? { role: "admin", open: true } : null;
  if (!payload) return fallback;

  if (payload.r === "a") return { role: "admin" };
  if (payload.r === "l") {
    const link = await getShareLink(payload.c);
    if (!link || !linkIsActive(link)) return fallback;
    return {
      role: "link",
      code: link.code,
      linkId: link.id,
      label: link.label,
      permissions: link.permissions,
    };
  }
  return fallback;
}

export async function requirePageSession(permission?: Permission): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/entrar");
  if (permission && session.role === "link" && !session.permissions.includes(permission)) {
    redirect(`/?denegado=${permission}`);
  }
  return session;
}

export function checkAdminPassword(candidate: string): boolean {
  return safeEqualStr(candidate, getAdminPassword());
}

export function isSecureRequest(request: Request): boolean {
  if (process.env.FUBOL_INSECURE_COOKIES === "1") return false;
  if (new URL(request.url).protocol === "https:") return true;
  const forwarded = request.headers.get("x-forwarded-proto");
  return forwarded?.split(",")[0]?.trim() === "https";
}

export function attachAdminSession(response: NextResponse, request: Request): void {
  response.cookies.set(SESSION_COOKIE, signToken({ r: "a" }, ADMIN_TTL), {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/",
    maxAge: Math.floor(ADMIN_TTL / 1000),
  });
}

export function attachLinkSession(response: NextResponse, code: string, request: Request): void {
  response.cookies.set(SESSION_COOKIE, signToken({ r: "l", c: code }, LINK_TTL), {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/",
    maxAge: Math.floor(LINK_TTL / 1000),
  });
  void touchShareLink(code);
}

export function clearSession(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
}

export function baseUrl(request: Request): string {
  const configured = process.env.FUBOL_BASE_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  const url = new URL(request.url);
  // `x-forwarded-host` is attacker-controlled unless a reverse proxy we own is
  // the only way in: believing it turned every redirect built from this value
  // into an open redirect. Set FUBOL_BASE_URL (or FUBOL_TRUST_PROXY) behind a
  // proxy; otherwise only the Host header is used.
  const forwardedHost = env.trustProxyHeaders ? request.headers.get("x-forwarded-host") : null;
  const forwardedProto = env.trustProxyHeaders ? request.headers.get("x-forwarded-proto") : null;
  // Inside the container request.url is built from HOSTNAME (0.0.0.0), which the
  // browser on the LAN cannot use. The Host header still carries the address the
  // client actually typed, so prefer it over the bind address.
  const host = forwardedHost ?? request.headers.get("host") ?? url.host;
  const proto = forwardedProto ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

export async function validateLinkAccess(
  code: string,
  pin: string | null,
): Promise<{ ok: true } | { ok: false; reason: "invalid" | "pin"; status: number }> {
  const link = await getShareLink(code);
  if (!link || !linkIsActive(link)) return { ok: false, reason: "invalid", status: 404 };
  if (link.pinHash && !env.openAccess && !verifyPin(pin ?? "", link.pinHash)) {
    return { ok: false, reason: "pin", status: 401 };
  }
  return { ok: true };
}
