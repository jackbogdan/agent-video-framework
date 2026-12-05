---
name: keynote-film
description: >
  Produce an Apple-style announcement film for a product update in any project: a script
  answering the viewer's questions, one generated location with drone bookends and a video
  wall, real UI beats recorded from the product, motion graphics, voice and music, rendered
  and validated against a quality rubric. Use when the user asks for a launch or release
  video, a keynote, or an Apple-style announcement film. Not for a quick narrated walkthrough
  (use walkthrough-video) or static UI crops (use product-shots).
compatibility: >
  ffmpeg/ffprobe, Python 3 with opencv-python and numpy, Node 20+ with Playwright,
  agent-video-framework CLI (`avf keynote`) or MCP tools (`avf_lint_keynote`,
  `avf_render_keynote`), optional image generation CLI, ELEVENLABS_API_KEY (voice & music),
  and optional FAL_KEY or OPENROUTER_API_KEY for generated video motion.
metadata:
  framework: agent-video-framework
  workflow: keynote-film
---

# Keynote Film

Make the film the way `references/runbook.md` says, step by step. It is the whole procedure,
with the command for each step and the check that must pass before the next. This page is the
contract; the runbook is the how.

`<skill>` below is this skill's directory (`skills/keynote-film/`). Its `scripts/` hold every
production tool the runbook names; `references/` hold the rules, grammar (`announcement-grammar.md`),
and frame-level research behind them.

## Engine & Tools

Use whichever interface your agent host provides:

- **MCP tools**: `avf_doctor`, `avf_lint_keynote`, `avf_render_keynote`
- **CLI**: `avf keynote <film.json> --lint`, `avf keynote <film.json> <outDir> --still 12`, `avf keynote <film.json> <outDir> --preview`, `avf keynote <film.json> <outDir> --narrate`
- **Shell helper**: `<skill>/scripts/render.sh <film.json> <outDir> [flags]` (auto-discovers the framework engine, or uses `$AVF_ENGINE`)

## Before anything

1. **Inspect the repo's brand & profile.** Look for `KEYNOTE.md` in the project (root, `docs/`, or a
   `keynotes/` folder) AND inspect the target codebase's design tokens (CSS variables, Tailwind theme,
   fonts, icon/logo, light/dark polarity). The built-in keynote styles are a starting baseline, NOT a
   fixed house look — always set `film.theme` (`accentA`, `accentB`, `accentC`, `font`, `display`),
   appropriate shot `backdrop`s, and `subtitleTheme` so the film is unmistakably on-brand for that
   product. If there is no `KEYNOTE.md`, write one with the user from `references/project-profile.md`
   (or `examples/KEYNOTE.example.md`) and save it before producing anything.
2. **Collect the update.** Release notes, changelog, or merged work since the last release.
   Every claim and number in the film comes from there.
3. **Scratch outside the repo:** `~/.cache/agent-video-framework/keynote-sets/<project>/<version>/`.
   Reference footage for style study stays out of the repo too, and is deleted after study.
4. **Keys never enter the repo.** `FAL_KEY` lives in the environment or
   `~/.config/agent-video-framework/fal.env`; `OPENROUTER_API_KEY` in the environment or
   `~/.config/agent-video-framework/openrouter.env`; `ELEVENLABS_API_KEY` in the environment
   or local untracked `.env`.

## The film (non-negotiables)

- **Script first.** Open on the questions the viewer has about the update; each chapter
  answers one. Each act is one continuous voice take with `{cues}` (`references/film-format.md`).
- **One place.** A single generated location, many planned angles, one LED wall seen only in
  its hero framing. Floor plan first; every angle generated from the establishing plate and
  the plan.
- **Drone in, drone out, music only there.** An establishing aerial (the building as an
  architect's clean work), a drone move onto the hero wide, the wall powers on, then the
  voice. At the end the wall says it's available, powers off, and the drone leaves.
- **Every shot has a purpose.** No empty cutaways, no black frames. Environment shots carry a
  section title, the wall, or a drone move.
- **The real product, performing.** UI beats are recordings of the real UI (`scripts/capture/record.mjs`
  or walkthrough engine captures) or morphs that land exactly on the real element: real states,
  real offsets, real metadata. Never a stand-in that doesn't become the product.
- **Opening title = pure branding.** Show the product's icon/logo (`icon`) and product name (`text`) on `"backdrop": "brand"` — never add secondary meta-eyebrow text like `"Product Showcase"` or `"Introducing"`.
- **Motion expresses the idea — don't fall back to screenshot crops (`lift`) for concepts** (`references/craft.md`): use `triptych` (built-in glyphs or custom SVGs + cue-synced focus ring `{id.1..3}`), `diagram` (connected steps), `bars`, `pick`, `category`, and on-brand animated `bento` to visually explain how charters, rules, modes, or pipelines work without forcing viewers to squint at screenshots.
- **Money first:** generated video is billed per second (Seedance 1080p ~$14 per 10 s clip).
  Never call Fal or OpenRouter video generation without the user's approval of an estimated total
  (`scripts/fal-motion.py --estimate` / `scripts/openrouter-video.py --estimate`); reuse the
  project's existing set and drone footage, prove the whole cut at 480p (default; 1080p only for
  approved finals; clips are saved without audio), and edit (mask, trim, reverse) before regenerating.
- **Bookends in one of two modes** (`references/runbook.md` §2, `references/transitions.md`):
  **A. single shot**, one continuous generated move between a start and an end keyframe; or
  **B. multi-shot**, a funnel of scale (geography -> approach -> destination) in short
  start-frame-only moves cut on motion, only the destination settling. Every keyframe is a
  camera in the layout, painted over its clay view and confirmed with `scripts/set/check-keyframe.py`
  before any video is generated from it.

## Done means validated

A film ships only when `python3 <skill>/scripts/validate-film.py FILM.json RENDER_DIR --review review.json`
prints `OVERALL PASS` (`references/quality-rubric.md`: automated gates A1–A11, review R1–R12
scored strictly from a contact sheet through every shot and handover). Publish the MP4 with
`validation.json` and `review.json`, and report the path, the runtime, and anything scored below 2.

When the user gives feedback, fix it, then record reusable lessons in the project's `KEYNOTE.md`
(or `references/runbook.md` for general rules) so the next film starts from it.
