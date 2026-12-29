# Design principles

Quality bar: the Apple TV app. Generous space, large type, and the title's own artwork as the
colour. No gimmicks.

## Which file wins

`web/src/app/layout.tsx` loads three stylesheets, and later ones override earlier ones:

1. `globals.css`: base layout and components. Some of its tokens are old values.
2. `design.css`: the current look ("cine de medianoche"). **Its `:root` tokens are the real ones.**
3. `tv.css`: adjustments for TV.

Use the tokens (`--bg`, `--panel`, `--ink`, `--muted`, `--line`), never raw hex. The names
`--lime*` are historical: today they hold the crimson accent.

`audit/17_DESIGN.md` and `.impeccable/surfaces/` describe earlier directions with other colours.
If they disagree with `design.css`, `design.css` is what ships.

## Rules

- Artwork comes only from the catalogue. If it is missing, use a neutral fallback, not a made-up poster.
- Focus is always visible, and everything works with a keyboard or remote.
- Large tap targets and plain words: one of the users is an older adult.
- Any motion must stop with `prefers-reduced-motion`.
- No horizontal page scroll at 390, 768 or 1440 px.
