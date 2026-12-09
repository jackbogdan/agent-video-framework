# Agent Video Framework

[![Watch the Agent Video Framework Primer (46s narrated MP4)](assets/avf-primer-preview.gif)](assets/avf-primer.mp4)

> **▶ [Watch the full narrated HD primer (`assets/avf-primer.mp4`)](assets/avf-primer.mp4)** · [Synced captions (`assets/avf-primer.srt`)](assets/avf-primer.srt) · [Source script (`examples/repo-primer/film.json`)](examples/repo-primer/film.json)
>
> *Generated end-to-end by `agent-video-framework` itself with local offline Kokoro-82M narration (`af_heart`, `fp32`) — zero API keys, < 2 MB mastered MP4.*

A portable, tool-agnostic framework that gives any AI coding agent (Claude Code, Cursor,
Antigravity, Codex, OpenCode, Windsurf, Cline, or custom MCP clients) a complete production
pipeline for:

1. **Product Walkthrough Videos** (`skills/walkthrough-video`) — declarative JSON action
   scripts -> live semantic target resolution -> interaction-only Playwright capture ->
   parallel content-hashed ElevenLabs TTS -> checkpoint gating -> single-pass hardware-encoded
   ffmpeg compositing with synced subtitles/karaoke.
2. **Framed Product Shots** (`skills/product-shots`) — element-measured UI crops with
   proportional padding, deterministic staging, and automated quality gates (never raw
   full-viewport dumps).
3. **Hybrid Product Showcases** (`examples/hybrid-showcase/`) — real recorded clips of your
   app (`screen` with auto-camera + cursor, `lift` callouts) woven with polished keynote-style
   interstitials (`title`, `words`, `stat`, `motion` bento, `recap`, `endcard`) — **zero image
   generation, zero video generation, zero virtual sets**. Run it locally with `npm run example:hybrid`.
4. **Keynote Announcement Films** (`skills/keynote-film`) — script-first launch
   films with a generated architectural set, drone bookends, LED video wall, real product UI
   beats, kinetic typography, continuous voice takes with `{cue}` alignment, ducked `-16 LUFS`
   music mastering, and a 23-point automated + contact-sheet quality rubric.

> **Using an AI agent?** Point your agent at this repo and ask:
> *"Read `AGENTS.md` and `FRAMEWORK.json`, then adopt this video framework for my project."*

---

## Quick Start

```bash
# 1. Install dependencies & build
npm install
npm run build
npx playwright install chromium

# 2. Verify local prerequisites (ffmpeg, ffprobe, encoder, Playwright, Kokoro, optional keys)
npm run doctor

# 2b. (Optional) Pre-download Kokoro-82M for offline local TTS (zero API keys)
npm run setup:kokoro

# 3. Run the unit test suite
npm test
```

### Run via CLI (`avf`)

```bash
# Discover live accessible targets on any running web app
node dist/cli.js discover http://localhost:3000 --query "New"

# Validate & preflight a walkthrough script
node dist/cli.js validate examples/walkthrough.example.json
node dist/cli.js exec examples/walkthrough.example.json out/preflight

# Record a walkthrough video (silent by default; add --narrate for voiceover)
node dist/cli.js record examples/walkthrough.example.json out/walkthrough
node dist/cli.js record examples/walkthrough.example.json out/walkthrough --narrate --tts kokoro --no-subtitles

# Capture a framed product screenshot
node dist/cli.js screenshot http://localhost:3000 out/hero-card.png \
  --target '{"role":"region","name":"Overview"}' --padding 0.14

# Lint, preview, render MP4, or export an interactive HTML player running the whole film live in code
node dist/cli.js keynote examples/keynote-film.example.json --lint
node dist/cli.js keynote examples/keynote-film.example.json out/keynote --still 2
node dist/cli.js keynote examples/keynote-film.example.json out/keynote --preview
node dist/cli.js keynote examples/keynote-film.example.json out/keynote --narrate --tts kokoro --voice af_heart --no-subtitles --html
node dist/cli.js keynote examples/keynote-film.example.json out/keynote --narrate --tts kokoro --voice af_heart --no-subtitles --html-only
```

### Local Offline Voiceover with Kokoro-82M (Zero API Keys)

`agent-video-framework` ships with [`kokoro-js`](https://www.npmjs.com/package/kokoro-js) so you can synthesize natural 24kHz narration locally without an ElevenLabs account or Python setup:

```bash
npm run setup:kokoro                   # one-time download of full-precision fp32 ONNX weights (~326MB)
npm run avf -- setup-kokoro --voices   # list top voices with official Kokoro quality grades (28 English voices bundled)
```

**Recommended settings:** Use full-precision **`fp32`** (default) with Kokoro's highest-graded voices — **`af_heart` (Grade A)**, **`af_bella` (Grade A-)**, or **`bf_emma` (Grade B-, UK)**. Male Kokoro voices top out at Grade `C+` (`am_fenrir`, `am_puck`, `am_michael`); pass `--dtype q8` (`~92MB`) only if you want a smaller/faster quantized download.

Use it via CLI (`--tts kokoro --voice af_heart`), environment variable (`AVF_TTS_PROVIDER=kokoro`), or in `film.json` (`"voice": { "provider": "kokoro", "voiceId": "af_heart", "dtype": "fp32" }`). Passing `--no-subtitles` keeps the video footage clean while still emitting synced `.srt` and `.vtt` caption sidecar files.

---

## Connect to Any AI Tool

### Option A — MCP Server (works in Claude Code, Cursor, Antigravity, Windsurf, Cline, etc.)

Add to your tool's MCP configuration:

```json
{
  "mcpServers": {
    "agent-video-framework": {
      "command": "node",
      "args": ["/ABS/PATH/TO/agent-video-framework/dist/mcp-server.js"],
      "env": {
        "ELEVENLABS_API_KEY": "${ELEVENLABS_API_KEY}"
      }
    }
  }
}
```

Exposed MCP tools:
- `avf_doctor` — verify ffmpeg, ffprobe, hardware encoder, Playwright, and keys
- `avf_list_skills` — return the framework catalog (`FRAMEWORK.json`) for self-onboarding
- `avf_discover_targets` — live accessible target lookup (`role`, `name`, `surface`)
- `avf_validate_script` — schema & authoring lint for walkthrough scripts
- `avf_validate_surfaces` — headless script preflight or `surface-map.json` contract check
- `avf_capture_screenshot` — framed, element-measured product screenshot with quality gates
- `avf_record_walkthrough` — full walkthrough video pipeline
- `avf_lint_keynote` — schema & announcement-grammar lint for keynote films
- `avf_render_keynote` — render keynote stills, fast previews, or full mastered MP4 films

### Option B — Agent Skills (`SKILL.md`)

Copy or symlink `skills/` into any tool that supports the Agent Skills standard:
- `skills/walkthrough-video/`
- `skills/product-shots/`
- `skills/keynote-film/`

### Option C — Recursive Plugin (`manifestFormat: 2`)

This repository is packaged directly as a **Recursive** plugin ([`plugin.json`](plugin.json), [`mcp-servers.json`](mcp-servers.json), [`rules/`](rules/), [`skills/`](skills/)):

```bash
# Link or clone into Recursive's local plugins folder
ln -s /ABS/PATH/TO/agent-video-framework ~/.recursive/settings/plugins/local/agent-video-framework
```

Recursive loads the 3 skills, agent rules, settings UI (`ttsProvider`, `kokoroVoice`, `kokoroDtype`, optional API keys), onboarding steps, and the `agent-video-framework` stdio MCP server automatically.

See [`docs/ADOPTION.md`](docs/ADOPTION.md) for copy-paste instructions for **Recursive**, **Claude Code**,
**Cursor**, **Antigravity**, **Codex CLI**, **OpenCode**, and **CI pipelines**.

---

## Architecture at a Glance

```
Walkthrough pipeline:
  validate ──► narrate (ElevenLabs, content-cached, parallel) ─┐
           └──► record (Playwright, interactions only, cached) ─┴─► checkpoint gate ─► composite (1 ffmpeg pass)

Keynote film pipeline:
  KEYNOTE.md + film.json ──► validate-film / lint
    ──► continuous-take voice + cue timestamps (ElevenLabs)
    ──► plates / sets / real UI beats (Playwright virtual-time 60fps)
    ──► deterministic HTML stage renderer (Chromium frame-stepped)
    ──► -16 LUFS music + voice master + contact sheet + 23-point rubric validation
```

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for deep architectural details, caching
keys, motion/sync contracts, and native macOS Swift overlay helpers (`native/macos/`).

---

## Environment Variables

Copy `.env.example` to `.env` (never commit `.env`):

| Variable | Required? | Used for |
|----------|-----------|----------|
| `AVF_TTS_PROVIDER` | Optional | Default TTS engine: `elevenlabs` (default) or `kokoro` (local offline Kokoro-82M) |
| `AVF_KOKORO_VOICE` | Optional | Default Kokoro-82M voice ID (default `af_heart` [Grade A]; also `af_bella` [A-], `bf_emma` [B-], `am_fenrir`/`am_puck` [C+]) |
| `AVF_KOKORO_DTYPE` | Optional | Kokoro-82M ONNX precision: `fp32` (default, ~326MB, best articulation), `fp16` (~163MB), `q8` (~92MB), `q4`, `q4f16` |
| `ELEVENLABS_API_KEY` | Optional | ElevenLabs TTS (`--narrate --tts elevenlabs`) and keynote music |
| `FAL_KEY` | Optional | Keynote generated video motion (`fal-motion.py`) |
| `OPENROUTER_API_KEY` | Optional | Budget keynote video testing (`openrouter-video.py`) |
| `AVF_CACHE_DIR` | Optional | Override cache root (default `~/.cache/agent-video-framework`) |
| `AVF_CONFIG_DIR` | Optional | Override config/spend-ledger dir (default `~/.config/agent-video-framework`) |
| `DEMO_ENGINE_FFMPEG` / `DEMO_ENGINE_FFPROBE` | Optional | Override `ffmpeg` / `ffprobe` binary paths |

Silent walkthrough recordings, headless preflight validation, framed product screenshots, silent keynote previews/stills, and **local Kokoro-82M narrated films** require **zero API keys**.
