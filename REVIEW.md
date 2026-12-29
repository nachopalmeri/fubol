# Review guide

Report what would hurt a real viewer or leak something. Give file and line, and how it fails.

## Always check

- Credentials or tokenised URLs reaching a response, page, log, test fixture or doc.
- A new `/api/admin/*` route without `requireAdmin()`.
- A server-side fetch of an outside URL that skips `web/src/lib/http.ts`.
- One failing source or addon that blocks the page instead of falling through to the next.
- Something shown as live or playable without having been checked.
- A bug fix without a test that fails when the fix is removed.

## Keep it short

- At most five small remarks, and none that lint or typecheck already catch.
- Skip `audit/`, `docs/research/`, `blood/evidence/` and lockfiles.
- Read `docs/SECURITY.md` before raising a security point: some risks are accepted on purpose.
