---
version: 1
slug: "web-src-app-page-tsx"
primary_target: "web/src/app/page.tsx"
related_targets: []
---

# Inicio (home)

Scope: the home route `/` of the Fubol web app, plus the shared shell (top bar, bottom nav, tokens) that the rest of the app inherits. Mode: Operate.

Audience and job: the owner and his family open Fubol on a notebook (first), a TV/PC (second) or Google TV (third) and want to start watching in one or two actions: resume what they were watching, jump into a live channel, or pick a movie/series.

## Direction contract
THESIS: The category standard played straight at Apple TV app finish. The first screen answers "what do I watch now" by placing a feature and the two personal lists (resume, live now) side by side, instead of a full-bleed carousel that pushes everything below the fold.
OWN-WORLD: Pure black ground; the title's own artwork is the only colour. System sans throughout (SF Pro on Apple, Segoe UI Variable on Windows), heavy weights and tight tracking for headings. White pill primary buttons, translucent pill secondary buttons, 14-20px radii, Fubol lime (#c8ff4d) only as the focus ring and brand mark, live red (#d70015) only for live state.
STORY: The visitor sees the featured title, where they left off, and what is live now. One click plays. Below that come the catalogue rows, then the agenda.
FIRST VIEWPORT: Top bar with brand, underlined section tabs and a Buscar pill. Then the "Para ver hoy" heading. Below it, on the left (about 60%), a rotating feature card with the artwork, title, meta and Reproducir / Más info. On the right, a column with "Seguir viendo" (up to 4 compact rows with progress) and "En vivo ahora" (up to 2 rows with a live marker). Signature move: a fixed ambient backdrop behind the page that crossfades to the artwork of whichever card has hover or focus. Mobile stacks the feature above the lists and uses a bottom tab bar.
FORM: canon (standing exit chosen by the user), quality bar Apple TV app; seed:0f23ed56e86948ba
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
