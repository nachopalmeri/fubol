# Fubol

Family web app for live football, movies and series. The app is in `web/` (Next.js 16, hls.js,
SQLite). `web/AGENTS.md` has the Next.js rules. The rest of the repo is the older
AIOStreams/Caddy stack and the subtitle-sync work in `blood/`; do not touch them from an app change.

## Read before deciding

- `docs/PRODUCT.md`: who it is for and what matters.
- `docs/DESIGN.md`: how it looks and which CSS file wins.
- `docs/SECURITY.md`: what we protect and what we accept.
- `REVIEW.md`: what a review looks for.

## Rules

- Before saying a change in `web/` works, run the `verify` skill.
- UI copy is in Spanish (rioplatense).
- Work on a branch and open a PR. Never push to `main` and never merge: the owner merges.
- This repo is public: no tokens, source URLs, family codes or real names of relatives anywhere.
- Fix the cause, with the smallest change that does it, and add a test that fails without the fix.
