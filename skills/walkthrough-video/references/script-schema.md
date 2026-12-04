# Walkthrough Script Schema

A walkthrough script is a declarative JSON file consumed by `avf validate`, `avf exec`,
`avf tts`, and `avf record` (or the equivalent MCP tools).

## Top-level structure

```jsonc
{
  "platform": "web",                      // "web" | "macos" | "ios"
  "url": "http://localhost:3000",
  "readySelector": "[data-ready=\"true\"]",
  "windowWidth": 1440,
  "windowHeight": 900,

  // Deterministic targets: query params appended to every navigation.
  // `recording=1` is added automatically. Point demos at a seeded mode so every
  // run starts from identical state; `seeded: true` skips setupActions.
  "target": { "query": { "demo": "1" }, "seeded": true },

  "narration": {
    "voiceId": "JBFqnCBsd6RMkjVDRZzb",
    "modelId": "eleven_turbo_v2_5",
    "segmentGap": 0.8
  },

  // Optional subtitle theme (defaults to dark translucent box with white text when narrate is enabled).
  // Accepts a preset name ("dark" | "light" | "brand" | "bold" | "minimal") or an override object.
  "subtitles": {
    "preset": "dark",
    "backgroundColor": "#000000",
    "backgroundOpacity": 0.78,
    "textColor": "#FFFFFF",
    "fontFamily": "Helvetica Neue",
    "fontSize": 46,
    "padding": 14,
    "marginBottom": 64
  },

  "setupActions": [ /* off-camera setup; skipped when target.seeded is true */ ],

  "segments": [
    {
      "scene": "opening",                 // opening | arc | closing (organizational)
      "narration": "Here is the workspace overview.",
      "timing": "during",                 // "during" (narration over actions, last frame holds)
                                          // or "before" (first frame holds for clip, then actions run)
      "actions": [
        {
          "type": "click",
          "target": { "role": "button", "name": "New Project" },
          "attentionDuration": 0.45,
          "postAssert": { "visible": "[role=\"dialog\"]" },
          "retries": 2
        },
        {
          "type": "checkpoint",
          "name": "dialog-open",
          "expected": { "visible": "[role=\"dialog\"]" }
        }
      ]
    }
  ]
}
```

## Supported action types

| Type | Key fields | Behavior |
|------|------------|----------|
| `navigate` | `url`, `readySelector` | Navigate to path or URL (auto-merges `target.query` + `recording=1`) and settle |
| `click` | `target` or `selector`, `cursorDuration`, `attentionDuration`, `postAssert`, `retries` | Smooth 60Hz critically-damped pointer travel, optional point->beat->activate, click, settle, verify |
| `type` | `target` or `selector`, `text`, `clear` | Focus element and type realistic keystrokes |
| `keyPress` | `key` | Press keyboard shortcut (e.g. `"Meta+k"`, `"Enter"`, `"Escape"`) |
| `scroll` | `target` or `selector`, `deltaY` / `deltaX` | Scroll container or page and settle |
| `wait` | `duration` | Extra dwell after settle (keep short; narration holds are synthesized automatically) |
| `waitForSelector` | `target` or `selector`, `timeout` | Wait until element is visible |
| `verify` | `expected` | Assert DOM/text/visibility/URL state without capturing a checkpoint screenshot |
| `checkpoint` | `name`, `expected` | Capture screenshot + evaluate assertions; failures gate video output (exit code `2`) |

## Semantic target resolution

Prefer `target` over raw CSS `selector`:

- Shorthand string: `"target": "Save"` (matches unique accessible name across interactive roles, labels, placeholders, titles, and text)
- Structured object:
  ```json
  {
    "role": "button",
    "name": "Save",
    "within": "[role=\"dialog\"]",
    "exact": true,
    "nth": 0
  }
  ```
- Supported fields: `role`, `name`, `label`, `placeholder`, `title`, `text`, `surface` (`data-surface`), `testId` (`data-testid`), `selector` (CSS escape hatch), `within` (container CSS selector), `exact` (default `true`), `nth` (0-based index when repetition is intentional).

Every action **fails hard** on missing or ambiguous targets unless `optional: true` is explicitly set.

## Narration timing & caching

- Recording logs each segment's `[videoStart, videoEnd)` in the raw capture.
- `buildTimeline` stretches each segment to `max(actionDuration, narrationDuration)` using `tpad` frame holds, offsets audio clips with `adelay`, and retimes captions (`VTT`, `SRT`, and optional burned `ASS` subtitles/karaoke from ElevenLabs character alignment).
- Cache root defaults to `~/.cache/agent-video-framework` (override with `AVF_CACHE_DIR` or `--cache-dir`).
- Recording fingerprint excludes narration text and voice settings, so editing narration recomposites from the cached raw video in seconds.
