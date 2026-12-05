# AGENTS.md — Adopting Agent Video Framework

This file is the fast-start specification for any AI coding agent (Claude Code, Codex, Cursor,
Antigravity, OpenCode, Windsurf, Cline, or custom agent loops) reviewing or adopting this
repository.

## What this framework provides

One unified TypeScript/Playwright/ffmpeg engine plus three standard Agent Skills (`skills/*/SKILL.md`),
a CLI (`avf`), a stdio MCP server (`avf-mcp`), keynote production scripts, and optional macOS
native Swift overlay helpers.

### Decision tree: pick the right workflow

| Goal | Skill to load | Primary engine command / MCP tool |
|------|---------------|-----------------------------------|
| Feature demo, PR walkthrough, onboarding video, narrated UI clip | `skills/walkthrough-video/SKILL.md` | `avf record` / `avf_record_walkthrough` |
| **Hybrid product showcase** (real app clips + polished interstitials, zero image/video gen) | `skills/walkthrough-video/SKILL.md` + `examples/hybrid-showcase/README.md` | `avf record` -> `avf keynote` (`screen`, `lift`, `title`, `words`, `stat`, `motion`, `recap`, `endcard`) |
| Release-note images, changelog embeds, crisp framed UI crops | `skills/product-shots/SKILL.md` | `avf screenshot` / `avf_capture_screenshot` |
| Full Apple-style launch announcement film (generated set, drone bookends, LED wall, voice + music, rubric) | `skills/keynote-film/SKILL.md` | `avf keynote` / `avf_render_keynote` |

For a machine-readable index of every skill, script, CLI command, and MCP tool, read `FRAMEWORK.json`.

## Adopting this framework into a target project

When a user asks you to adopt `agent-video-framework` in another repository, follow these steps:

1. **Install & verify prerequisites**
   ```bash
   npm install
   npm run build
   npx playwright install chromium
   npm run doctor
   npm run setup:kokoro   # optional: pre-download Kokoro-82M fp32 (~326MB) for offline local voiceover (zero API keys)
   ```
2. **Connect to the user's agent tool** (see `docs/ADOPTION.md` for exact config snippets):
   - Copy or symlink `skills/*` into the tool's skills folder (e.g. `.claude/skills/`, `.cursor/skills/`, `.agents/skills/`, or global skills directory).
   - Register the stdio MCP server (`node <repo>/dist/mcp-server.js` or `npx tsx <repo>/src/mcp-server.ts`) if the tool supports MCP.
   - Or invoke the CLI directly (`node <repo>/dist/cli.js <cmd>` / `avf <cmd>`).
3. **Prepare the target project**
   - Ensure the app has a deterministic demo/seeded URL (e.g. `?demo=1` or fixture account) — never record live private user data.
   - Copy starter templates from `examples/` into the target project (e.g. `demos/walkthrough.json`, `demos/shots.json`, or `keynotes/KEYNOTE.md` + `keynotes/film.json`).
   - Run `avf discover <app-url>` to inspect live accessible roles and names instead of inventing brittle CSS selectors.
4. **Preflight before rendering**
   - Walkthroughs: `avf validate <script.json>` -> `avf exec <script.json>` -> `avf record <script.json> out/`
   - Keynotes: `avf keynote <film.json> --lint` -> `--still <sec>` -> `--preview` -> `--narrate` -> `validate-film.py`

## Non-negotiable guardrails for agents

1. **Never commit API keys or secrets.** Keep `ELEVENLABS_API_KEY`, `FAL_KEY`, and `OPENROUTER_API_KEY` in environment variables, local untracked `.env`, or `~/.config/agent-video-framework/*.env`.
2. **Always get budget approval before paid video generation.** Before calling `skills/keynote-film/scripts/fal-motion.py` or `openrouter-video.py`, run with `--estimate` and get explicit user approval for the total spend. Prove cuts at 480p before rendering 1080p finals.
3. **Never ship unverified media.** Walkthrough videos must pass checkpoint gates (`exit 0`); keynote films must pass `validate-film.py` (`OVERALL PASS`); inspect rendered frames visually before reporting completion.
4. **Prefer semantic targets over CSS selectors.** Target `{ "role": "button", "name": "Save" }` or `"Save"` so recordings survive layout refactors. Ambiguity is a hard failure by design.
5. **No long `wait` padding for narration.** Walkthrough recording captures interactions only; the compositor synthesizes frame holds to match measured TTS clip durations.
6. **Use high-fidelity voiceover settings, clean footage + `.srt` sidecar, and conditional subtitle safe-zone spacing.** Narrated walkthroughs and hybrid/keynote videos emit synced `.srt` and `.vtt` caption files automatically (whether subtitles are burned or not). Pass `--no-subtitles` (`subtitles: false`) when the user wants clean footage with an external `.srt` file. **Only shift slide/visual content upward or reserve a bottom subtitle safe-zone when there is no voiceover (silent cut with burned captions) or when burned subtitles are explicitly enabled.** When a video has voiceover without burned subtitles, compose slides, custom visuals, bentos, and diagrams centered across the full 16:9 canvas with balanced top/bottom padding (the keynote stage enforces this automatically via `subtitleSafeZone`). For local offline TTS via Kokoro-82M (`--tts kokoro`), **default to `dtype: "fp32"` (full precision) and Kokoro's top-graded voices — `af_heart` (Grade A) or `af_bella` (Grade A-), or `bf_emma` (Grade B-) for UK English** — and avoid low-grade (`D`/`F`) voices; male Kokoro voices top out at `C+` (`am_fenrir`, `am_puck`, `am_michael`), so offer quick audition clips if the user prefers a male voice or ElevenLabs. When subtitles are burned, use a clean, un-outlined dark translucent box (`rgba(0,0,0,0.78)`) with thin white text (`bold: false`), logical sentence/clause breaks (no single-word orphan cues), and up to 2 balanced lines. Write natural numerals (`2.5`, `18`, `0.8s`) in scripts rather than spelling them out (`two point five`) so subtitles stay crisp while TTS speaks them naturally.
7. **Always customize for the target repository's brand — across EVERY slide, not just fonts — and keep the opening title purely brand-focused.** The built-in visuals are a starting baseline, NOT a fixed house style. Before producing a video for a user's repo, inspect its design system (CSS variables, Tailwind theme, fonts, brand colors, logo/mark SVG, light/dark polarity, border radius, surface style) and populate `film.theme` (`mode: "light" | "dark"`, `background`, `surface`, `surfaceAlt`, `ink`, `inkSoft`, `border`, `radius` — e.g. `0` for sharp editorial grids or `16` for rounded SaaS, `surfaceStyle: "editorial" | "apple" | "glass"`, `font`, `display`, `mono`, `accentA`, `accentB`, `accentC`). Use `"backdrop": "brand"` (not dark `night`/`graphite` copied from a dark-mode example) on intro, words, section cards, stats, recap, and endcard. On the opening `title` slide, show pure product branding (`icon` brand mark + `text` product name) — **never add secondary meta-eyebrow text** like `"Product Showcase"`, `"Feature Demo"`, `"Introducing"`, or `"Company · Product Showcase"`. Let the bento inherit `theme.mode` and `theme.surfaceStyle` with on-brand animated graphics per tile (`hero`, `gauge`, `pulse`, `nodes`, `bars`, `flow`, `chips`, `diff`, `ui`), and adapt `subtitles` (`preset` or individual tokens) so the entire film looks unmistakably native to that product.
8. **Tell one coherent story with visual variety — infer conceptual motion graphics instead of falling back to dense screenshots, and never jump or hard-cut into nothing.** Every clip and shot handoff must make narrative sense to a first-time viewer:
   - **Explain concepts with Apple Keynote motion graphics, NOT `lift` screenshots**: Whenever you are explaining *how a rule, charter, policy, permission model, architecture, or set of pillars works* (e.g. a Product Quality Charter, verification stages, or model tiers), do **not** crop a static screenshot of prose text with `lift`. Instead, infer and synthesize a clean conceptual `motion` visual:
     - `triptych` with built-in icons (`shield`, `check`, `eye`, `browser`, `code`, `merge`, `layers`, `lock`, `users`, `sparkles`, `cpu`, `globe`, `gauge`, `terminal`, `file-check`, `zap`, `bot`, `sliders`, `play`, `rocket`) or custom SVGs + cue-synced focus ring (`{id.1}`, `{id.2}`, `{id.3}`) for 3 pillars, modes, or charter standards
     - `diagram` for 3–4 step pipelines/protocols with animated directional arrows
     - `bars` for tiers, benchmarks, or comparisons
     - `category` for ecosystem breadth, `stat` for one dramatic metric, and `bento` for the closing overview
     Reserve `lift` strictly for isolating a single concrete, unmistakable live UI widget or metric the viewer already saw on screen (`lift.at <= screen.from + screen.duration`), entering with `"in": "rise"` or `"dissolve"`.
   - **Complete every UI arc**: Never chop off a `screen` recording mid-click or mid-flow. Record one focused journey per clip, include a `1.2–1.5s` `wait` after page/tab navigations so the camera zooms out to `wide` and holds a clear beat of context on the new screen, and check `planContinuityIssues()` warnings before shipping.
   - **Smooth handoffs**: Use `"in": "dissolve"` for smooth story beats (`title -> words`, `title -> diagram -> screen`, `screen -> triptych`, `stat -> screen`, `bento -> recap -> endcard`) so nothing slams into an unrelated frame.

## Repository layout

- `src/` — TypeScript rendering engine (`cli.ts`, `mcp-server.ts`, `engine.ts`, `drivers/web.ts`, `compositor.ts`, `tts.ts`, `screenshot.ts`, `keynote/*`)
- `skills/` — Portable Agent Skills (`walkthrough-video`, `product-shots`, `keynote-film`) with references and keynote production scripts
- `native/macos/` — Optional macOS/iOS ScreenCaptureKit + Swift cursor/karaoke overlay pipeline
- `examples/` — Validated starter JSON scripts and `KEYNOTE.md` project profile template
- `docs/` — Tool-by-tool adoption guide (`ADOPTION.md`) and architecture reference (`ARCHITECTURE.md`)
- `tests/unit/` — Vitest unit test suite covering schema, timeline, compositor, targets, TTS cache, keynote planner, and MCP server
