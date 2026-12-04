# Native macOS / iOS Recording & Overlay Helpers

> For **web apps**, use the cross-platform TypeScript/Playwright engine (`avf record` or the
> `avf_record_walkthrough` MCP tool). Use this directory for **native macOS desktop apps**,
> **iOS Simulator recordings**, or standalone Swift cursor/karaoke post-production overlays.

## Contents

| File | Role |
|------|------|
| `record.sh` | Audio-first native recording pipeline (TTS -> timing -> ScreenCaptureKit -> Swift cursor/karaoke overlay -> ffmpeg mux) |
| `cursor-overlay.swift` | Native CoreGraphics/AVFoundation compositor: real macOS system cursors, 60Hz critically-damped pointer travel, click press dip + bloom ripple, auto camera zoom, seamless cursor return loop |
| `karaoke-overlay.swift` | Word-level highlighted caption renderer |
| `narrate-tts.swift` | Swift ElevenLabs TTS narration helper for native pipeline runs |
| `recording-models.swift` | Shared Swift data models for action timing and cursor telemetry |
| `generate-captions.py` | VTT/SRT/ASS caption generator from timing & alignment JSON |

## Usage

```bash
./native/macos/record.sh <action-script.json> <output.mp4> [options]
```

Common flags:
- `--narrate` — generate ElevenLabs TTS narration (`ELEVENLABS_API_KEY` required)
- `--subtitles` / `--karaoke` — render subtitles or word-level highlighted captions
- `--zoom-mode auto|loupe|fullPage` — camera focus mode (`auto` is default)
- `--motion-profile showcase|classic` — pointer/click/zoom motion profile (`showcase` is default)
- `--background <path>` — wallpaper image behind the captured window
- `--loop-safe` — disable B-frames for flicker-free autoplay loops
- `--validate` — extract verification frames at key action timestamps
- `--no-compile` — reuse previously compiled Swift binaries in `.build/recording/`

## Requirements (macOS only)

- macOS with Xcode Command Line Tools (`swiftc`)
- `ffmpeg` and `ffprobe`
- Screen Recording permission granted to your terminal / runner process
- Optional `ELEVENLABS_API_KEY` for `--narrate`
