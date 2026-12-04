---
name: product-shots
description: >
  Derive key UI flows and states from shipped features, stage realistic demo data, and
  capture marketing-grade framed product shots (element-measured crops with padding and
  automated quality gates, not full-viewport dumps). Use for release notes, changelogs,
  documentation embeds, website screenshots, and before/after UI evidence. For narrated
  demo videos use walkthrough-video; for launch films use keynote-film.
compatibility: >
  Node 20+, Playwright Chromium, agent-video-framework CLI (`avf screenshot`, `avf discover`,
  `avf surfaces`) or MCP tools (`avf_capture_screenshot`, `avf_discover_targets`,
  `avf_validate_surfaces`).
metadata:
  framework: agent-video-framework
  workflow: product-shots
---

# Product Shots

Produce **marketing-grade, framed UI crops** that show a specific feature in context — not
full-screen browser dumps and not walkthrough videos.

| Use `product-shots` | Use `walkthrough-video` instead |
|---------------------|---------------------------------|
| Release note images, docs embeds, before/after stills | Narrated demo video + feature story |
| One crisp image per feature | Multi-step interactive narrative |
| Element-measured bounding box + balanced padding | Timeline with synced cursor + narration |

## Engine & Tools

- **MCP tools**: `avf_discover_targets`, `avf_capture_screenshot`, `avf_validate_surfaces`
- **CLI**:
  - `avf discover <url> [--query "..."] [--role dialog]`
  - `avf screenshot <url> <out.png> [--target "..."] [--selector "..."] [--padding 0.14] [--min-width 400] [--min-height 220]`
  - `avf surfaces --map surface-map.json --url <url>`

## Process

### 1. Derive shots from what shipped
Read release notes, PR descriptions, changelogs, or UI diffs and extract **2–4 high-signal
shots** (quality over quantity). For each candidate, write one line:

> **{id}** — {user-visible outcome} — route `{path}` — target `{role/name or focused child region}` — staging: {what must be true on screen}

Reject candidates that are:
- Purely backend / CLI / invisible refactors
- Generic full-page "here is the app" views
- Empty states unless the feature *is* the empty state

### 2. Target focused child regions, not page roots
Prefer accessible `role` + `name` or focused child containers over page-level wrappers:

| Avoid | Why | Prefer |
|-------|-----|--------|
| Full settings page | Too dense, tiny text | Focused card, section, or dialog |
| Full-viewport modal backdrop | Captures empty dim overlay | Inner dialog container (`[role="dialog"]`) |
| `body` / `main` | Full viewport dump | Smallest component proving the feature |

Use `avf discover` / `avf_discover_targets` when an element's accessible name is unknown.
Add a stable `data-surface` attribute only for unlabeled layout/crop regions or repeated
controls that cannot be cleanly disambiguated.

### 3. Stage realistic demo data
Never capture empty tables, placeholder lorem ipsum, or live private user data:
- Use your app's seeded demo mode or fixture account (e.g. `?demo=1`).
- Run `setup` actions (`click`, `type`, `press`, `waitForSelector`) to open popovers, search
  palettes, or detail drawers before measuring the element.
- Keep theme, viewport (`1440x900` @ `2x` DPR by default), and sidebar state consistent
  across all shots in a release.

### 4. Capture and verify quality gates
Every framed capture measures the element's `boundingBox`, applies proportional padding
(`paddingRatio`, default `0.12`), enforces `minWidth` / `minHeight`, and checks quality gates:
- `minFileBytes`: rejects blank/corrupt renders
- `minElementWidth` / `minElementHeight`: rejects collapsed or hidden elements
- `minClipWidth` / `minClipHeight`: ensures crisp embed readability
- `maxViewportWidthRatio` (optional): catches accidentally matching a full-viewport overlay

See `references/shot-spec-and-staging.md` and `examples/product-shots.example.json` for the
multi-shot spec format and quality gate configuration.

### 5. Inspect visually before publishing
Never trust exit code `0` alone — open each produced PNG and verify:
- Text is sharp and legible at intended embed width.
- No clipped modals, overlapping tooltips, or loading spinners.
- Surrounding padding frames the subject cleanly without distracting unrelated chrome.

## Success criteria

- [ ] Shot list maps directly to user-visible shipped changes
- [ ] Every required shot targets a unique semantic control or focused child region
- [ ] Realistic fixture/demo data is staged (no empty lists or private user data)
- [ ] All quality gates pass (`ok: true`, zero validation errors)
- [ ] Visual inspection confirms clean framing and legibility
