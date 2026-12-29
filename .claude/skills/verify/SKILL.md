---
name: verify
description: Prove a change to the Fubol web app (web/) works end to end by running the real production build and using it. Use before saying any change in web/ works, before opening a PR, and after a dependency upgrade.
---

# Verify Fubol

Unit tests passing is not proof. Run the app and use it.

## 1. Checks (what CI runs)

```bash
cd web
npm ci            # only when node_modules is missing or the lockfile changed
npm run check     # typecheck, lint, tests
```

## 2. End-to-end smoke test

```bash
node ../.claude/skills/verify/smoke.mjs          # builds, then tests
node ../.claude/skills/verify/smoke.mjs --no-build   # reuse the last build
```

It starts the production build on port 3111 with an empty temporary data folder and a
throwaway password, so it never touches `web/data` or a real source. It proves that:

- visitors without a session are sent to `/entrar`, and the admin API refuses them;
- a wrong password fails and the right one opens the panel;
- a family link opens the app, cannot use the admin API, and stops working when revoked;
- a link with a PIN asks for the PIN and never takes it from the URL;
- every main page renders, and forged stream tokens are refused.

Exit code 0 means every line says `ok`.

## 3. Look at it (any visible change)

Start `npm run dev` (port 3001) and open the changed page in the browser. Check 390, 768 and
1440 px wide, keyboard focus, and no horizontal scroll. The password is in
`web/data/admin-password.txt`, or set `FUBOL_ADMIN_PASSWORD` to a throwaway value first.

## What this cannot prove

Real playback needs the owner's sources, which are not in the repo and not in the cloud. With
no sources, empty lists are correct. If a change touches playback, failover or subtitle sync,
say plainly that it was not tested against a real stream.

## Keep it useful

When a bug gets past this skill, add a check for it to `smoke.mjs` in the same PR as the fix.
