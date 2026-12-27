# Fubol in Blood (local prototype)

A rewrite of Fubol's screens, rules and subtitle engine in Blood 0.0.25, compiled
to WebAssembly. It runs only on your machine with synthetic content. It does not
replace `web/`.

## Run

Needs Node 24+, ffmpeg, PowerShell 7 with the Windows voices *Zira* and *Sabina*
(for the spoken fixtures), and Ubuntu in WSL with the pinned compiler.

```sh
wsl -d Ubuntu -- bash blood/tools/bootstrap.sh   # once: compiler, no system install
wsl -d Ubuntu -- bash blood/tools/build.sh       # Blood tests and fubol.wasm
cd blood
node tools/fixtures.mjs                          # original clips, voices, subtitles
node server.mjs                                  # http://localhost:3001
```

Set `FUBOL_DEMO_HLS` to `hls.light.min.js` if `web/node_modules` is not installed.

## Automatic subtitle sync

Open `/movie/orbita`. The served Spanish track has two scene cuts and the English
one has the wrong frame rate, on purpose. Both are corrected from the audio.

- Loudness per 10 ms (voice band), then speech against cue intervals.
- Tries the 23.976 / 24 / 25 fps pairs and allows shifts that change at cuts.
- Applies a result only when, in every run of lines, most lines start where
  somebody starts talking and no other shift comes within 20% of the chosen one
  (right tracks lead by 61 to 78%, wrong ones by 1 to 2%). Otherwise the track
  is left as it was and the manual buttons stay.
- Alignment runs in a worker (about 0.7 s for 2,500 lines), at most four queued.
- Cached by video file and track text. The manual nudge is added on top.

## Home

Poster rows with a side rail on wide screens, original SVG art rendered by the
WebAssembly and arrow-key navigation, following the Nuvio screenshot the owner
referenced. No debrid service or torrent aggregator is part of this.
`node tests/shots.mjs <label>` captures it at 390 and 1440 px (see `evidence/`).

## Test and measure

```sh
node --test tests/                                      # server contract
PLAYWRIGHT_MODULE=<dir> node tests/browser.mjs          # Chrome, port 3001
node tools/bench-sync.mjs                               # writes evidence/sync.json
FFSUBSYNC=<exe> node tools/compare-ffsubsync.mjs        # writes evidence/ffsubsync.json
```

Worst start-time error at p95, 90 lines over 6.5 minutes, four audio and language
pairs (see `evidence/`):

| Damage | Before | Blood | ffsubsync 0.5.1 defaults |
|---|---|---|---|
| constant shift (1.8 to 47 s) | 47.3 s | 20 ms | 110 ms |
| frame-rate drift | 19.2 s | 25 ms | 85 ms |
| one or two scene cuts | 21 s | 30 ms | 12 to 37 s |
| another film's track | refused | refused, 0 of 40 random tracks accepted | applied anyway |

## Limits

- The audio is synthetic voices over quiet, noise or chords. Real films with
  music, overlapping voices and effects are **not measured**.
- The thresholds were chosen on these fixtures. Real speech could be refused
  more often than here, or need different values.
- A few stray lines already wrong inside a good file stay as they are.
- Loud noise (0 dB) is refused. ffsubsync still gets within 2.6 s there.
- Embedded subtitle tracks and provider matching by file hash are not built.
- A local file up to 300 MB is decoded in the page; its result is not cached.

## Parity with `web/`

| Area | Here | Missing |
|---|---|---|
| Home, search, films, series, languages, access pages | screens with a fixed four-title catalog | real catalogs, posters, series metadata |
| Player | HLS and MP4, seek, copy fallback, stall handling, progress | multi-audio, quality choice, TV remote and touch gestures |
| Subtitles | ES, EN, dual, local file, manual and automatic sync | provider search, tap-to-sync |
| Live | one synthetic match, agenda, channel matching | real sources, probing, relay, stream proxy |
| Accounts | in-memory local sessions and family links | real auth, persistent links |
| Admin | pause source, create and revoke links | addons, sources, debrid, torrent, Letterboxd |
