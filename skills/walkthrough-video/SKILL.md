---
name: walkthrough-video
description: >
  Record automated, narrated or silent product walkthrough and feature demo videos from a
  declarative JSON action script. Uses live semantic targets, interaction-only capture,
  content-hashed TTS and recording caches, single-pass hardware-accelerated compositing,
  and checkpoint-gated output. Use when creating feature demos, PR walkthroughs, onboarding
  videos, or release walkthrough clips. For static UI crops use product-shots; for cinematic
  Apple-style launch films use keynote-film.
compatibility: >
  Node 20+, Playwright Chromium, ffmpeg/ffprobe, agent-video-framework CLI (`avf`) or MCP
  server (`avf_record_walkthrough`, `avf_validate_script`, `avf_discover_targets`,
  `avf_validate_surfaces`). Optional ELEVENLABS_API_KEY for TTS narration. Optional macOS
  Swift toolchain for native desktop/iOS captures via native/macos/record.sh.
metadata:
  framework: agent-video-framework
  workflow: walkthrough-video
---

# Walkthrough Video

Produce deterministic, checkpoint-gated product walkthrough videos where **narration,
cursor choreography, and UI state never drift out of sync**.

## Pipeline

```
validate ──► narrate (cached, parallel) ─┐
        └──► record (interactions only) ─┴─► checkpoint gate ─► composite (1 ffmpeg pass)
```

Why this works fast and reliably:
1. **Interaction-only capture**: the browser never sits idle waiting for voiceover length.
   The compositor synthesizes smooth frame holds (`tpad`) to match exact measured TTS durations.
2. **Concurrent TTS & capture**: ElevenLabs clips are content-hashed globally by
   `hash(text|voice|model|format)` and run in parallel with recording.
3. **Content-cached recordings**: tweaking narration or captions recomposites in seconds
   without relaunching the browser.
4. **Hard checkpoint gates**: failed assertions or missing targets abort publication (CLI exit
   code `2`) — never emit a broken video.

## Engine & Tools

Use whichever interface your agent host provides:

- **MCP tools**: `avf_doctor`, `avf_discover_targets`, `avf_validate_script`, `avf_validate_surfaces`, `avf_record_walkthrough`
- **CLI**:
  - `avf doctor` — verify ffmpeg, ffprobe, hardware encoder, and keys
  - `avf discover <url> [--query "..."] [--role button]` — inspect live accessible targets
  - `avf validate <script.json>` — schema & anti-pattern check
  - `avf exec <script.json> [outDir]` — headless preflight rehearsal (no video)
  - `avf record <script.json> <outDir> [--narrate] [--subtitles] [--karaoke]` — full video pipeline

## Step-by-step workflow

### 1. Check environment & target app
- Run `avf doctor` (or `avf_doctor`).
- Confirm the target app is running and reachable (seeded demo mode or fixture account — never record sensitive user data).

### 2. Discover semantic targets (no giant selector maps)
- Prefer live semantic targets (`role` + accessible `name`, or shorthand `"Save"`).
- Call `avf discover <url> --query "..."` (or `avf_discover_targets`) only when a label is unknown or ambiguous.
- Resolution requires **exactly one visible match**; ambiguity fails with up to 5 nearby candidates instead of silently clicking `.first()`.
- Reserve CSS `selector` or `data-surface` for unlabeled layout/crop regions or repeated controls that cannot be disambiguated with `within` or `nth`.

### 3. Author the action script
See `references/script-schema.md` for the full schema and `examples/walkthrough.example.json` for a starter template.

Structure the narrative cleanly:
1. **Opening**: establish context on a clean, populated state (never an empty placeholder list unless showing empty-state UX).
2. **Core arc**: demonstrate the workflow step by step; attach `postAssert` on state-changing clicks and `checkpoint` actions at key milestones.
3. **Closing**: hold `>= 1.2s` on the final settled state (or return to the opening state for seamless looping).

### 4. Directing interactions (motion contract)
See `references/motion-and-sync-contract.md` for the complete motion & sync specification.

Keep every interaction to one of two patterns:
1. **Activate**: move to target and click in one continuous action (`cursorDuration` optional).
2. **Point -> beat -> activate**: add `"attentionDuration": 0.45` (range `0.35–0.65s`) on a `click` action so the pointer arrives, holds briefly for the viewer to register the control, then triggers.

Rules:
- Never add long `wait` actions to pad for narration — holds are synthesized automatically at composite time.
- Pointer arrival and trigger timestamps are logged independently on the recorded video clock.
- Do not author manual zoom keyframes; let the motion profile derive focus from interaction telemetry.

### 5. Preflight before recording
Always validate and rehearse before emitting a final video:
```bash
avf validate script.json
avf exec script.json out/preflight
```
Fix any missing targets, ambiguous controls, or failed `postAssert` / `checkpoint` checks.

### 6. Record and inspect
```bash
# Silent feature clip (fast default)
avf record script.json out/

# Narrated walkthrough — burns baseline dark-background / white-text subtitles by default (+ VTT/SRT)
avf record script.json out/ --narrate

# Customize subtitle preset or colors (dark | light | brand | bold | minimal)
avf record script.json out/ --narrate --subtitle-theme brand
avf record script.json out/ --narrate --subtitle-bg "#111827" --subtitle-bg-opacity 0.85 --subtitle-color "#FFFFFF"

# Word-level highlighted karaoke captions, or opt out of burned subtitles
avf record script.json out/ --narrate --karaoke
avf record script.json out/ --narrate --no-subtitles
```
Narration is opt-in (`--narrate`) and requires `ELEVENLABS_API_KEY` on cache misses (cached lines replay offline).
When `--narrate` is enabled, burned subtitles default to **on** using an un-outlined **dark translucent box / thin white text** treatment (`rgba(0,0,0,0.78)`, `#FFFFFF`, `bold: false`, up to 2 balanced lines with logical sentence/clause splits and no single-word orphan cues).

### Adapt to the product's brand
Treat the default styling as a clean baseline — before finalizing a video for any repository, inspect its design system (brand colors, fonts, light/dark polarity) and customize `"subtitles"` in `script.json` (or `--subtitle-theme` / `subtitleTheme` in `avf_record_walkthrough`) so captions match the product.

Inspect outputs (`out/checkpoints/*.png`, final `.mp4` duration, and first/middle/last frames via ffmpeg) to confirm:
- Opening state is hydrated and clean.
- Every intended UI state change is clearly visible.
- No blank/black frames, broken overlays, or abrupt tail cuts.

## Native macOS / iOS recordings

For native macOS desktop windows or iOS Simulator apps, use `native/macos/record.sh` (which compiles and caches native Swift helpers for ScreenCaptureKit capture, real macOS system cursor sprites, bloom click ripples, auto camera zoom, seamless cursor return loops, and karaoke captions). See `native/macos/README.md`.

## Success criteria

- [ ] `avf validate` reports zero errors and no avoidable long-wait warnings
- [ ] `avf exec` preflight passes all actions and assertions
- [ ] Final recording exits `0` (all checkpoints passed)
- [ ] Visual inspection confirms readable framing, clean transitions, and no black/corrupt frames
- [ ] Narration/captions (when enabled) match what is actually on screen
