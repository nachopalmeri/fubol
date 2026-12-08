# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- Nacho (owner and admin) and his family: his mother plus two or three relatives. Mixed skill: the design serves both a technical user and a non-technical one with the same interface, at a middle level of detail (confirmed 2026-12-08).
- Screens, in priority order (confirmed 2026-12-08):
  1. Notebook.
  2. TV and desktop PC.
  3. Chromecast / Google TV.
  The phone also has to work.

## Product Purpose
A home-made Stremio: one place to watch live football and sports channels, movies and series, with Spanish subtitles that are in sync, from anywhere. It brings together what is good in Stremio and Nuvio and is more customizable.

## Positioning
All four are core and equal (confirmed 2026-12-08):
- Live football and sports channels.
- Movies and series.
- Subtitles that are in sync (audio sync, consensus between tracks, tap-a-line sync, manual nudge).
- A family link (`/f/CODE`) that lets relatives watch without an account or an install.

## Operating Context
- Web app (Next.js) served from a home server: Docker plus a Cloudflare tunnel, with a Vercel front.
- Live sources use multiple origins with automatic failover. Video on demand comes from Stremio addons (Torrentio, Comet, MediaFusion and others) through AIOStreams and a local torrent server.
- The admin panel manages sources and family links.

## Capabilities and Constraints
- Routes:
  - Home, live (`/live`), movies (`/peliculas`), series (`/series`), search (`/buscar`).
  - Title pages (`/movie/...`), the player (`/watch`), the family link (`/f/CODE`), admin, and a learning page (`/aprender`).
- Does not include scrapers for premium signals or unlicensed IPTV lists. It only plays sources the operator configures. Paid Argentine channels (ESPN Premium, TNT Sports AR) are not available.
- The browser cannot do BitTorrent, ffmpeg, or custom headers. The home server does that work; see `tasks/todo.md` for the plan to go without a home server.
- Copy is in Spanish (rioplatense).

## Brand Commitments
- Name: Fubol. There is an existing icon at `web/src/app/icon.svg`.
- Visual direction (chosen 2026-12-08): the category standard, played straight, with no gimmick. The quality bar is the Apple TV app: generous space, large type, and backgrounds taken from the title's own artwork.

## Evidence on Hand
- Real catalog data: posters and metadata from Cinemeta/TMDB through the addons, plus live channel lists from the configured sources.
- No testimonials or usage numbers exist; do not invent them.

## Product Principles
1. Press play and it plays: the user never has to pick a source. Failover is automatic and errors explain what to do next.
2. One interface for the expert and the beginner: the advanced controls are reachable but never in the way.
3. Subtitles are first-class, not a setting buried three menus deep.
4. Built for the couch as much as for the desk: readable at a distance and usable without a mouse.

## Accessibility & Inclusion
- Usable by a non-technical older adult: large tap targets and plain-language copy.
- Usable from a TV at a distance and by keyboard or remote (focus always visible).
