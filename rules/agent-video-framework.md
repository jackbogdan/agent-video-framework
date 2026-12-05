---
name: Agent Video Framework
description: "Brand-native product walkthroughs, framed screenshots, and Apple-style keynote showcases using Playwright, ffmpeg, and offline Kokoro-82M or ElevenLabs voiceover."
---

# Agent Video Framework Rules

Use the bundled skills (`walkthrough-video`, `product-shots`, `keynote-film`) and the `agent-video-framework` MCP server (`avf_*` tools) when creating product videos or marketing screenshots.

## Core guardrails

1. **Match the target product's brand across every slide.** Inspect the repo's design tokens (colors, light/dark polarity, typography, border radius, logo SVG) and populate `film.theme` + `"backdrop": "brand"` everywhere. Keep opening `title` slides purely brand-focused (`icon` + product name) — never add meta-eyebrows like `"Product Showcase"` or `"Introducing"`.
2. **Tell one unbroken story with conceptual motion graphics.** Explain concepts, charters, architectures, and tiers with `motion` templates (`triptych` with built-in glyphs, `diagram`, `bars`, `bento`, `stat`) instead of cropping static prose screenshots with `lift`. Never cut off a recorded UI flow mid-action; add a `1.2–1.5s` `wait` after page/tab navigations so the camera holds a clear beat of context.
3. **Prefer semantic targets and verify before shipping.** Discover live accessible roles/names with `avf_discover_targets` instead of brittle CSS selectors. Pass checkpoint gates (`avf_validate_surfaces`) and visually inspect rendered frames before shipping.
4. **Voiceover, captions, and subtitle safe-zone.** For local offline narration via Kokoro-82M (`--tts kokoro`), default to **`dtype: "fp32"`** and top-graded voices (**`af_heart` [A]**, **`af_bella` [A-]**, or **`bf_emma` [B-]** for UK; male Kokoro voices top out at `C+`). Synced `.srt` and `.vtt` files are always emitted when narrated — pass `--no-subtitles` (`subtitles: false`) whenever clean footage + external `.srt` is preferred. **Only shift content upward or reserve a bottom subtitle safe-zone when there is no voiceover (silent cut with burned captions) or when burned subtitles are explicitly enabled** — when voiced without burned subtitles, compose slides and custom visuals centered across the full 16:9 canvas with balanced top/bottom padding.
5. **Never commit secrets or run paid video generation without approval.** Keep `ELEVENLABS_API_KEY`, `FAL_KEY`, and `OPENROUTER_API_KEY` in plugin settings or untracked env files, and always estimate cost before paid video generation.
