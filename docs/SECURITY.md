# Security: what we protect and what we accept

A private app for one family, not a public service. Use this to judge how serious something is.
The older AIOStreams stack has its own review in `audit/03_SECURITY.md`.

## What matters, most important first

1. **Provider credentials**: debrid keys, and the tokens inside addon, M3U and Xtream URLs. They must
   never reach a page, an API response, a log or the repo (`web/src/lib/admin-redaction.ts`).
2. **The home server and its network.** The app fetches URLs that users and playlists provide, so
   private addresses are blocked (`assertSafeUrl` in `web/src/lib/http.ts`).
3. **The admin panel.** Whoever controls it controls the sources.
4. **Family links and PINs.** A leaked link lets someone watch; it must never let them administer.

## Who we defend against

- Someone on the internet who finds the address.
- A relative's link that was forwarded to someone else.
- A hostile or compromised addon, playlist or subtitle file.

## Rules that must hold

- Every `/api/admin/*` route calls `requireAdmin()`.
- A token signed for one purpose (stream, relay, subtitle) never opens another.
- PINs are checked only by `POST /api/auth/link`, with lockout, and never read from a URL.
- Revoking a link ends the sessions it opened.
- `x-forwarded-*` headers are trusted only with `FUBOL_TRUST_PROXY=1`.
- Production `script-src` has no `unsafe-eval`.

## What we accept

- `FUBOL_OPEN_ACCESS=1` turns logins off on purpose and is meant to be temporary. Even then,
  credentials stay masked and changing a source URL asks for the password.
- Someone with a valid family link can share what they see. We do not add DRM.
- A new or revoked link can take a few seconds to apply, because each server caches the state briefly
  (`web/src/lib/state/index.ts`).
- Images may load from any host, because catalogue art does.

Do not add friction for relatives to prevent something on the "accept" list.
