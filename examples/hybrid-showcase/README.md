# Hybrid Product Showcase Example

A **middle tier** between a plain screen walkthrough and a full Apple-style keynote:

- **Real recorded clips of your app in use** (`screen` shots with 60fps lock-step smooth scrolling, automatic camera framing, post-navigation wide context beats, and synced cursor)
- **Apple-keynote conceptual visuals instead of dense screenshot crops**: use `motion` `triptych` (glowing icon tiles with moving focus ring `{id.1..3}` and 20 built-in glyphs), `diagram` (connected step pipelines), `bars` (tiers/comparisons), `category` (ecosystem breadth), `stat`, `words`, on-brand `bento`, `recap`, and `endcard` to explain how rules, charters, modes, and protocols work without making viewers squint at cropped UI text. Reserve `lift` strictly for isolating a single unmistakable UI widget or metric.
- **Pure brand opening title**: show your product's logo/mark (`icon`) and product name (`text`) on `"backdrop": "brand"` — never add generic secondary eyebrow labels like `"Product Showcase"` or `"Introducing"`.
- **Zero generated images, zero generated video, zero virtual sets, and zero paid video APIs** — 100% deterministic HTML/CSS + real Playwright recordings!

## Run it end-to-end

From the repository root (after `npm install && npm run build`):

```bash
# Full 1920x1080 @ 30fps render with Retina UI capture, smooth zooms/pans, and dark-box subtitles
npm run example:hybrid

# Fast half-res preview draft (960x540 @ 15fps)
npm run example:hybrid:preview

# Full 1080p with local Kokoro-82M voiceover (clean footage + synced .srt, zero API keys)
node examples/hybrid-showcase/run.mjs --narrate --tts kokoro --no-subtitles

# Export a playable HTML page that runs the entire showcase live in code (takes ~1s with --html-only)
avf keynote examples/hybrid-showcase/film.json out/film --narrate --no-subtitles --html-only
```

Outputs are written under `examples/hybrid-showcase/out/film/`:
- `pulsedeploy-2-5-hybrid-showcase.mp4` — the final stitched video
- `pulsedeploy-2-5-hybrid-showcase.sheet.jpg` — contact sheet for fast visual review
- `pulsedeploy-2-5-hybrid-showcase.srt` / `.vtt` — timed captions (always emitted when narrated)
- `html/index.html` — playable HTML presentation bundle (when `--html` or `--html-only` is passed)

## Make it on-brand for your product

The included styling is a **starting baseline** — adapt it to match the repository you are
recording:
- **Brand palette & typography**: set `"theme": { "accentA", "accentB", "accentC", "font", "display" }` in `film.json` from the target repo's CSS variables or Tailwind config.
- **Backdrop & bento polarity**: pick per-act/per-shot `backdrop` (`night`, `graphite`, `paper`, `mist`, `dawn`, `mint`, `lilac`, `sky`) and bento `tone` (`dark` or `light`) to complement your app's UI, and visualize every bento box with a distinct animated kind (`hero`, `gauge`, `pulse`, `nodes`, `bars`, `flow`, `chips`, `diff`, `search`, `ui`) rather than plain text-only tiles.
- **Subtitle theme**: defaults to an un-outlined dark translucent box (`rgba(0,0,0,0.78)`) with thin white text, up to 2 balanced lines, and logical sentence/clause splits. Override via `--subtitle-theme` or `subtitleTheme` (`preset`, `backgroundColor`, `backgroundOpacity`, `textColor`, `fontFamily`, `fontSize`, `bold`, `borderRadius`).

## How it works

| Step | Files | What happens |
|------|-------|--------------|
| 1. Target app | `demo-app.html` | Self-contained interactive console served locally by `run.mjs` |
| 2. Record real clips | `scripts/deploy-flow.json`, `scripts/rollback-flow.json` | `runWalkthrough()` captures `demo.mp4` + `demo.positions.json` + `demo.timing.json` with checkpoint gating |
| 3. Assemble hybrid film | `film.json` | `renderKeynote()` weaves `screen` (auto-camera + cursor) and `lift` shots with `title`, `words`, `stat`, `motion` (`bento`), `recap`, and `endcard` interstitials |

## Adapting this pattern to your own app

1. Replace `scripts/*.json` with walkthrough scripts pointing at your running app's seeded demo URL (use `avf discover <url>` to find resilient semantic targets).
2. Record each focused product clip with `avf record <flow.json> clips/<name>` — every recording emits `demo.mp4`, `demo.positions.json`, and `demo.timing.json`.
3. Reference those clips in your `film.json` as `"type": "screen"` (with `"camera": "auto"`, `"cursor": true`, `"frame": "window"`) and `"type": "lift"` (cropped callouts from a timestamp in the same clip).
4. Frame each clip with `"title"`, `"words"`, `"stat"`, `"motion"` (`bento`, `stack`, `bars`, `pick`), `"recap"`, and `"endcard"` interstitials.
5. Lint with `avf keynote film.json --lint`, preview with `--preview`, then render final with `--narrate`.
