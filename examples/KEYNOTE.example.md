# Project Keynote Profile (KEYNOTE.md)

Copy this template into your project root (`KEYNOTE.md` or `keynotes/KEYNOTE.md`) and fill it
in once. Every announcement film for your project reads this profile so brand, voice, staging,
and set remain consistent across releases.

## Brand

- **Product name**: Acme Studio
- **Tagline / promise**: Ship faster with automated workflows.
- **Primary font**: Inter / SF Pro Display
- **Mono font**: JetBrains Mono
- **Palette**:
  - Background: `#0B0D12`
  - Surface: `#151923`
  - Foreground: `#F5F7FA`
  - Accent: `#3B82F6`
- **Brand mark**: `assets/logo.svg` (transparent PNG/SVG, never cropped)

## Voice & Audio

- **Narrator voice ID** (ElevenLabs): `<voice_id>`
- **Model**: `eleven_v4` (or `eleven_turbo_v2_5` for fast drafts)
- **Tone**: Calm, direct, first-person plural ("we"), present tense, short phrases.
- **Music cue style**: Minimal acoustic/electronic pulse for drone bookends only; silent under UI explanations unless explicitly ducked.

## Recording the Real Product

- **Seeded demo URL**: `http://localhost:3000/?demo=1` (never record live private user data)
- **How to start the demo server**: `npm run dev:demo`
- **Auth / fixture account**: Seeded automatically when `demo=1` is present
- **Viewport & DPR**: `1440x900` @ `2x` (`2880x1800` video pixels)
- **Capture flows**:
  - `flows/overview.mjs` — landing on populated workspace
  - `flows/feature-a.mjs` — demonstrating core feature A

## Architectural Set (reused across films)

- **Set cache directory**: `~/.cache/agent-video-framework/keynote-sets/acme/set/`
- **Architecture brief**: Warm modern studio courtyard with concrete/timber massing, north daylight, single 16:9 LED wall visible only from the hero wide camera.
- **Bookend mode**: `multi-shot` (aerial -> courtyard approach -> hero wide) or `single-shot`

## Project-specific Lessons

- (Append visual or pacing lessons here after each film review so the next release starts ahead.)
