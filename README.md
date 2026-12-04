# Agent Video Framework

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
   app (`screen` with auto-camera + cursor, `lift` callouts) woven with polished Apple-style
   interstitials (`title`, `words`, `stat`, `motion` bento, `recap`, `endcard`) — **zero image
   generation, zero video generation, zero virtual sets**. Run it locally with `npm run example:hybrid`.
4. **Apple-Style Keynote Announcement Films** (`skills/keynote-film`) — script-first launch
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

# 2. Verify local prerequisites (ffmpeg, ffprobe, encoder, Playwright, optional keys)
npm run doctor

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

# Record a walkthrough video (silent by default; add --narrate --subtitles for voiceover)
node dist/cli.js record examples/walkthrough.example.json out/walkthrough
node dist/cli.js record examples/walkthrough.example.json out/walkthrough --narrate --subtitles

# Capture a framed product screenshot
node dist/cli.js screenshot http://localhost:3000 out/hero-card.png \
  --target '{"role":"region","name":"Overview"}' --padding 0.14

# Lint, preview, and render a keynote announcement film
node dist/cli.js keynote examples/keynote-film.example.json --lint
node dist/cli.js keynote examples/keynote-film.example.json out/keynote --still 2
node dist/cli.js keynote examples/keynote-film.example.json out/keynote --preview
node dist/cli.js keynote examples/keynote-film.example.json out/keynote --narrate
```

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

See [`docs/ADOPTION.md`](docs/ADOPTION.md) for copy-paste instructions for **Claude Code**,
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
| `ELEVENLABS_API_KEY` | Optional | Walkthrough TTS (`--narrate`), keynote voice, keynote music |
| `FAL_KEY` | Optional | Keynote generated video motion (`fal-motion.py`) |
| `OPENROUTER_API_KEY` | Optional | Budget keynote video testing (`openrouter-video.py`) |
| `AVF_CACHE_DIR` | Optional | Override cache root (default `~/.cache/agent-video-framework`) |
| `AVF_CONFIG_DIR` | Optional | Override config/spend-ledger dir (default `~/.config/agent-video-framework`) |
| `DEMO_ENGINE_FFMPEG` / `DEMO_ENGINE_FFPROBE` | Optional | Override `ffmpeg` / `ffprobe` binary paths |

Silent walkthrough recordings, headless preflight validation, framed product screenshots, and
silent keynote previews/stills require **zero API keys**.
