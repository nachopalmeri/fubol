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

Set `FUBOL_DEMO_HLS` to `hls.min.js` if `web/node_modules` is not installed (the
light build has no alternate audio).

## Player controls

Speed (0.75× to 2×, `<` and `>`), quality and audio track (`a`), shown only when
the stream has more than one. "A la deriva" is the fixture: a stream of our own
clip in two sizes with a Spanish and an English voice. On touch screens, one tap
plays or pauses and two taps on a side jump ten seconds.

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
bash tools/corpus-fetch.sh <dir>                         # ~650 MB of licensed speech
node tools/eval-corpus.mjs <dir>                         # writes evidence/corpus.json
```

Worst start-time error at p95, 90 lines over 6.5 minutes, four audio and language
pairs (see `evidence/`):

| Damage | Before | Blood | ffsubsync 0.5.1 defaults |
|---|---|---|---|
| constant shift (1.8 to 47 s) | 47.3 s | 20 ms | 110 ms |
| frame-rate drift | 19.2 s | 25 ms | 85 ms |
| one or two scene cuts | 21 s | 30 ms | 12 to 37 s |
| another film's track | refused | refused, 0 of 40 random tracks accepted | applied anyway |

This table is synthetic voices. Read "Real speech" below before quoting it.

## Where subtitles come from

In this order, and selectable in the player: tracks inside the video (text
codecs only), a provider on this machine (`FUBOL_SUBS_PROVIDER`, Stremio
subtitle resource, asked by OpenSubtitles hash; its candidates must pass the
audio check), then `<video>.es.vtt` / `.en.vtt` files. A local file and the
manual buttons are always available. Manual shifts are stored per title,
language and source. No real provider is connected: no keys, loopback only.

`FUBOL_LIBRARY=<folder>` adds your own `.mp4` files to the catalog. `[` and `]`
move subtitles by 100 ms, and typing on a list page searches. In the player:
arrows seek and set volume, 0-9 jump, Ctrl+Z undoes a far jump, `c`, `p`, `n`.

## When a correction is applied

`decide.mjs`, used by the server and by the evaluation. A constant shift or a
frame-rate fix that passes the audio gates is applied. A correction that says the
video has a scene more or less is applied only if the words heard agree within
1 s on every line; otherwise the track stays as it was, the player says why, and
"Probar la corrección" lets the viewer try it. Restablecer forgets it. Manual
shift and local files are always available.

## Written tracks, development and holdout (`tools/eval2.mjs`)

The recordings and the split were committed before any run
(`corpus/manifest.json`): AMI meetings and FLEURS test sentences, CC BY 4.0, no
music, none of them used before. The subtitles (`corpus/tracks/`) are
paraphrased and translated by a language model that never saw the aligner; they
are not human subtitles. Rules were tuned on development only, reviewed,
committed, and then holdout was run once.

| Holdout, right tracks: applied by itself | Blood | ffsubsync, `web/`'s gate |
|---|---|---|
| English audio, English subtitles | 10 of 36 | 35 of 36 (18 over 500 ms) |
| English audio, Spanish subtitles | 10 of 36 | 35 of 36 (18 over 500 ms) |
| Spanish audio, English subtitles | 6 of 9 | 9 of 9 (4 over 500 ms) |
| Spanish audio, Spanish subtitles | 6 of 9 | 9 of 9 (4 over 500 ms) |
| Over 500 ms, all four | 0 | 44, all over 2 s |
| p95 start error of what was applied, median / worst | 10 / 40 ms | 6.1 s / 40 s |
| Wrong tracks applied | 0 of 30 | 26 of 30 |
| Only the cases a constant shift can fix (50) | 26 applied, 0 bad | 48 applied, 4 bad |

- **Coverage is low.** Blood refuses 58 of 90: AMI meetings 10 of 54 applied,
  FLEURS 22 of 36. No scene removed or cut was applied by itself (2 were
  proposed, both right).
- **The words added nothing to these tracks:** every accept came from audio. With
  paraphrase there are too few shared three-word runs.
- **Severe error, outside the table.** A control with the spoken words verbatim
  (10 cases, holdout): 7 applied, 1 of them 15.5 s off on part of a two-cut track
  and 1 1.7 s off, both placed by words. Real word-for-word subtitles are common,
  so this is open. It was not fixed: that would tune on holdout.
- ffsubsync runs as `subsync/app.py` calls it, on the same first 240 s, with
  `web/`'s confidence function and `audioIsUsable`. `web/` also compares tracks
  from several providers; that part is not measured.
- Development results: `evidence/eval2-dev-baseline.json` (before the cut rules)
  and `eval2-dev-rules.json`. Holdout: `evidence/eval2-holdout.json`. To repeat:
  `bash tools/corpus2-fetch.sh <dir>`, then
  `FFSUBSYNC=<binary> node tools/eval2.mjs <dir> holdout`.

## Real speech (`tools/eval-corpus.mjs`)

These tables were measured at commit be23aa7, before the cut rules.

AMI Meeting Corpus and FLEURS, both CC BY 4.0, no music, downloaded by
`tools/corpus-fetch.sh` and not committed. Test set only (the AMI meeting
ES2002a is the one recording rules were tuned on). "Right" tracks have the
timing damaged in a known way or are under noise; accepted means applied.

| Right tracks accepted | Audio only | + words, before review | + words, shipped |
|---|---|---|---|
| English subtitles, AMI meetings (English audio) | 0 of 60 | 30 of 60 | **10 of 60** |
| English subtitles, FLEURS English audio | 7 of 16 | 16 of 16 | 16 of 16 |
| English subtitles, FLEURS Spanish audio | 14 of 16 | 14 of 16 | 14 of 16 |
| Spanish subtitles, FLEURS Spanish audio | 23 of 32 | 27 of 32 | 27 of 32 |
| Spanish subtitles, FLEURS English audio | 8 of 32 | 8 of 32 | 8 of 32 |
| Accepted but off by more than 500 ms (p95) | 0 | 2 | **1** |
| Wrong tracks accepted | 0 of 24 | 0 of 24 | 0 of 24 |

- Audio only: `evidence/corpus.json` (FLEURS 43 of 64 clean, 9 of 32 noisy).
  Before review: `evidence/corpus-words-before-review.json`. Shipped:
  `evidence/corpus-words.json`.
- The one bad accept is a two-cut English FLEURS track with a stretch about
  15 s off. It was not fixed: that would be tuning on the test set.
- "Shipped" adds a rule asked by the review: refuse if 12 lines in a row were
  never heard. It was written before the word results of the test set were read,
  and costs most of the meeting coverage. It also leaves the development meeting
  with 0 of 16 accepted. It was not retuned afterwards.
- Accepted cases are otherwise close: median start p95 10 to 40 ms, worst 158 ms.
- On AMI with the far microphone nothing is accepted.

**These word results are optimistic.** The test subtitles are word-for-word
transcripts; real subtitles shorten and rephrase, so fewer words match. The
script also tells the recognizer the spoken language, while the server lets it
detect it and translates for English tracks. Neither setup was measured with
real subtitles. FLEURS timelines are assembled by the script; AMI timing comes
from human word times. No film, series or dubbed audio has been tried.

## Hearing the video

`bash tools/listen-build.sh` (in WSL) builds Bloodstream's Whisper and fetches
`ggml-tiny` (78 MB); start the server with `FUBOL_LISTEN=<binary>` and
`FUBOL_LISTEN_MODEL=<model>`. It runs about 13 times faster than real time on 12
cores. It is used when the audio check is unsure, and on request to write
subtitles where there are none (English from any audio, Spanish only from Spanish
audio). Code from [erik-kroon/bloodstream](https://github.com/erik-kroon/bloodstream)
(MIT), licence in `listen/`.

## Against ffsubsync

On a 21-case subset (late, frame rate and two cuts per source), Blood applied 8,
all within 50 ms, none on AMI. ffsubsync 0.5.1 **with its defaults** put 14 within
500 ms; the other 7 were wrong or could not be measured (3 changed the line
count), and it moved 7 of 7 wrong tracks. This is not how `web/` runs it: the app
uses a constant offset, no frame-rate fix, and confidence and agreement gates, so
it would do neither as well nor as badly. That configuration was not measured.

FLEURS timelines are assembled by the script and their speech limits come from
measured energy, which favours the aligner. AMI limits come from human word
times. No film, series or dubbed audio has been tried.

## Current app against this one (`tools/compare-web.mjs`)

Median of 9 cold loads in Chrome, same PC, both offline, same three titles (the
original reads them from a mock add-on). The pages are not identical and the
original does more, so this is not a like-for-like speed claim.

| Home page | `web/` | Blood |
|---|---|---|
| Title visible | 297 ms | 168 ms |
| First paint / load | 176 / 206 ms | 60 / 51 ms |
| Requests / transferred | 28 / 200 KB | 7 / 131 KB |
| Script time / JS heap | 36 ms / 4.5 MB | 1.8 ms / 1.6 MB (WebAssembly memory not counted) |
| Server memory, idle / after | 122 / 180 MB | 73 / 75 MB |

Timings move with the machine's load: an earlier run gave 178 and 115 ms for
"title visible".

## Limits

- A few stray lines already wrong inside a good file stay as they are.
- Loud noise is refused.
- A local file up to 300 MB is decoded in the page.
- Picture subtitles (PGS, VobSub) are not read.

## Parity with `web/`

| Area | Here | Missing |
|---|---|---|
| Catalog | four built-in titles plus your own video folder, search | add-on catalogs, metadata, posters for your videos |
| Player | HLS and MP4, seek, copy fallback, stall handling, progress, keys, speed, quality and audio choice (HLS), touch gestures | audio choice inside an MP4, TV remote on the player, casting |
| Subtitles | embedded, local provider, sidecar, local file; ES, EN, dual; manual and automatic sync | a real provider, tap-to-sync, reliable sync on meetings and real films (see above) |
| Live | one synthetic match, agenda, channel matching | real sources, probing, relay, stream proxy |
| Accounts | local sessions, family links kept in SQLite | real auth |
| Admin | pause source, create and revoke links | add-ons, sources, debrid, torrent, Letterboxd |
