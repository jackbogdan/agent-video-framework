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
6. **Use the framework subtitle theme baseline.** Narrated walkthroughs burn subtitles by default using the dark-background / white-text box treatment (`preset: "dark"`, `BorderStyle=3`). Do not strip or replace it with unbacked text unless the user explicitly asks for another preset (`light`, `brand`, `bold`, `minimal`) or custom colors via `"subtitles"` / `--subtitle-theme` / `subtitleTheme`.

## Repository layout

- `src/` — TypeScript rendering engine (`cli.ts`, `mcp-server.ts`, `engine.ts`, `drivers/web.ts`, `compositor.ts`, `tts.ts`, `screenshot.ts`, `keynote/*`)
- `skills/` — Portable Agent Skills (`walkthrough-video`, `product-shots`, `keynote-film`) with references and keynote production scripts
- `native/macos/` — Optional macOS/iOS ScreenCaptureKit + Swift cursor/karaoke overlay pipeline
- `examples/` — Validated starter JSON scripts and `KEYNOTE.md` project profile template
- `docs/` — Tool-by-tool adoption guide (`ADOPTION.md`) and architecture reference (`ARCHITECTURE.md`)
- `tests/unit/` — Vitest unit test suite covering schema, timeline, compositor, targets, TTS cache, keynote planner, and MCP server
