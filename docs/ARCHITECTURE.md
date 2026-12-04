# Architecture

`agent-video-framework` unifies three media workflows on top of one deterministic engine
(`src/`), three portable Agent Skills (`skills/`), a CLI (`avf`), a stdio MCP server
(`avf-mcp`), and optional macOS native Swift overlay helpers (`native/macos/`).

## 1. Walkthrough Video Engine (`src/engine.ts`)

```
script.json
   │
   ▼
validateScript() ──► schema + anti-pattern checks (long wait warnings, missing targets)
   │
   ├──────────────────────────┐
   ▼                          ▼
generateNarration()       webDriver.record()
(ElevenLabs, parallel,    (Playwright, interaction-only,
 content-hashed cache)     content-hashed by interaction fingerprint,
   │                       60Hz showcase cursor easing, settle detection)
   └──────────┬───────────────┘
              ▼
       Checkpoint Gate ──► exit code 2 if any checkpoint fails (no video emitted)
              │
              ▼
       buildTimeline() ──► stretch segments to max(actions, narration) via tpad holds
              │
              ▼
        composite() ──► single ffmpeg pass (trim+tpad+concat+adelay+amix+ASS burn)
                        h264_videotoolbox hardware encode (libx264 fallback)
                        outputs: .mp4 + .vtt + .srt + checkpoint-report.json
```

### Key design choices

- **Live semantic targets (`src/targets.js`)**: Actions target accessible `role` + `name`,
  `label`, `placeholder`, `title`, `text`, `data-surface`, or `data-testid`. Exactly one
  visible match is required; ambiguity fails loudly with up to 5 nearby visible candidates.
- **Interaction fingerprint caching (`src/schema.ts`, `src/cache.ts`)**: Raw recordings are
  hashed solely on interactions/viewport/URL — excluding narration text — so script copy
  changes recomposite in seconds without relaunching Chromium.
- **Pluggable drivers (`src/driver.ts`)**: `webDriver` implements `DemoDriver` for Playwright
  web apps. Native macOS/iOS recordings can implement `DemoDriver` or run `native/macos/record.sh`.

## 2. Framed Product Shots (`src/screenshot.ts`)

`captureProductShot()` navigates to a seeded URL, runs optional setup actions, resolves a
semantic target or focused child selector, measures its live `boundingBox`, applies
proportional padding (`computeFramedClip`), enforces `minWidth`/`minHeight`, captures a 2x
Retina crop, and validates against quality gates (`minFileBytes`, `minElementWidth`,
`minElementHeight`, `minClipWidth`, `minClipHeight`, `maxViewportWidthRatio`).

## 3. Keynote Announcement Film Engine (`src/keynote/` + `skills/keynote-film/`)

```
KEYNOTE.md + film.json
   │
   ▼
validateFilm() ──► schema + Apple announcement grammar linter (announcement-grammar.md)
   │
   ▼
voice.ts + music.ts ──► continuous per-act ElevenLabs takes with {cue} alignment
                        + ducked music bed (-16 LUFS broadcast loudness)
   │
   ▼
plan.ts (pure, unit-tested) ──► shot timing, transitions, camera motion, cursor paths
   │
   ▼
render.ts + stage/{stage.html,stage.css,stage.js}
   ──► frame-stepped deterministic Chromium stage
   ──► cached JPEG frame extraction for exact source video seeking
   ──► outputs: <title>.mp4, <title>.vtt, <title>.sheet.jpg, film.plan.json, keynote-report.json
   │
   ▼
skills/keynote-film/scripts/validate-film.py
   ──► 11 automated gates (A1–A11) + 12 contact-sheet review checks (R1–R12)
```

### Keynote production scripts (`skills/keynote-film/scripts/`)

- **Set & plates**: `set/{blockout.py,bake.py,grade.py,key-element.py,sky-env.py,check-keyframe.py,render-splat.mjs}`, `plates/{align.py,gen.sh,upscale-still.py,wall-rect.py}`, `comp/{comp.html,comp.js,render.mjs}`
- **Motion & bookends**: `fal-motion.py` (cost-guarded Fal H3 Max / Seedance with spend ledger), `openrouter-video.py` (cost-guarded OpenRouter testing), `mask-motion.py`, `live-plate.py`, `composite-plate.py`, `drone-join.py`, `bookend.py`, `reframe.py`, `upscale.py`
- **Real UI capture**: `capture/record.mjs` (Chrome virtual-time 60fps deterministic recorder outputting `.raw.mp4`, `.positions.json`, `.timing.json`), `ui-clip.py`
- **Verification**: `check-jitter.py`, `validate-film.py`, `cut-shots.py`

## 4. Caches & Configuration

- **Engine cache**: `$AVF_CACHE_DIR` (fallback `$DEMO_ENGINE_CACHE_DIR`, default `~/.cache/agent-video-framework`)
  - `tts/` — ElevenLabs narration clips + character alignment JSON
  - `rec/` — interaction-fingerprinted raw recordings
  - `bin/` — content-hashed compiled Swift binaries (macOS native helpers)
- **Keynote config & spend ledger**: `$AVF_CONFIG_DIR` (default `~/.config/agent-video-framework`)
  - `fal.env` / `openrouter.env` — optional local provider keys (never inside a repo)
  - `video-spend-ledger.jsonl` — append-only audit log of every paid video generation call
