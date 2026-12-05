# Film format (keynote engine)

A film is JSON (`format: "keynote"`) of acts and shots, rendered frame by frame by the keynote
engine (`scripts/render.sh`). The authoritative types are the engine's `src/keynote/film.ts`;
this page is the working subset the runbook uses. Lint with `render.sh FILM.json --lint`.

## Top level

```json
{
  "format": "keynote", "title": "Product v2",
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "theme": {
    "mode": "light",
    "surfaceStyle": "editorial",
    "background": "#F5F1E8",
    "surface": "#FFFFFF",
    "surfaceAlt": "#EAE4D7",
    "ink": "#171614",
    "inkSoft": "#585550",
    "border": "#D4CEC1",
    "radius": 0,
    "accentA": "#F05336",
    "accentB": "#2C4DE0",
    "accentC": "#2E8064",
    "font": "Instrument Sans, sans-serif",
    "display": "Bricolage Grotesque, sans-serif",
    "mono": "JetBrains Mono, monospace",
    "fonts": [{ "family": "Bricolage Grotesque", "src": "fonts/display-bold.woff2", "weight": 700 }]
  },
  "voice": { "provider": "kokoro", "voiceId": "af_heart", "dtype": "fp32", "settings": { "speed": 1.0 } },
  "// or ElevenLabs": { "provider": "elevenlabs", "voiceId": "<ElevenLabs voice id>", "modelId": "eleven_v4" },
  "music": { "cues": [{ "src": "/abs/open.mp3", "at": "start", "gainDb": -3 },
                      { "src": "/abs/outro.mp3", "at": "end", "gainDb": -3, "endPad": 0.2 }], "duckDb": 12 },
  "acts": [ … ]
}
```
Use `"backdrop": "brand"` on acts/shots so intro, words, section titles, stats, recap, and endcard all render on the product's actual `theme.background` / `theme.mode` / `theme.surfaceStyle` instead of generic Apple dark/light backdrops. Omit `bento.tone` to inherit `theme.mode` automatically.

## Acts and the script

```json
{ "id": "context", "kind": "chapter", "scriptAt": 0.6, "scriptTail": 1.4,
  "script": "Let's start with what your agent knows. {cx} Right above the composer… {cx.1} Open it, and…",
  "shots": [ … ] }
```

- `script` is one voice take. Cues: `{id}` cuts to shot `id` on the next word; `{id.label}`
  shows its label/line on that word; `{id.N}` brings in item N of a motion shot (the shot gets
  `itemAt`); `{id@anchor}` makes a `demo` recording reach `action:N`, `arrive:N` or `aha` on
  that word.
- `scriptAt`: seconds into the act before the voice (open act: after the drone lands and the
  wall powers on). `scriptTail`: seconds held after the last word (close act: the whole drone
  out).
- A first shot started by a cue leaves the act's opening words over the previous shot's end or
  nothing: start the act's first shot with the act (no cue) unless that's intended.
- After a render, `film.plan.json` lists every shot's `start`, `duration`, `labelAt`, `itemAt`.

## Shots used by the runbook

| type | Fields | Use |
| --- | --- | --- |
| `clip` | `src`, `from`, `to`, `label` (string or lines), `labelSide: center\|left\|right`, `flight` | Environment angles with section titles; drone bookends (`flight: true` exempts the locked-camera gate); reframed UI recordings |
| `demo` | `src` (recording with `.timing.json`/`.positions.json`), `camera`, `from`, `to` | A live UI recording with the virtual camera and drawn cursor |
| `words` | `phrases`, `tone`, `backdrop` | A reinforcing line (different words from the voice) |
| `motion` | `template` + fields below | Motion graphics |
| `title`, `stat`, `lift`, `wall`, `stage`, `endcard`, `recap` | see `film.ts` | Older grammar; the runbook rarely needs them |

### Motion templates

| template | Fields | Idea |
| --- | --- | --- |
| `diagram` | `title`, `subtitle` (kicker), `tone: dark\|light` (optional, inherits `theme.mode`), `items: [{badge, label, sub, display, color}]` | Connected 3–4 step concept/architecture breakdown with animated directional arrows (`{id.1..N}` optional). Use to explain *how something works* cleanly without forcing viewers to squint at raw UI |
| `pick` | `items: [{src, sel?}]` (3x row captures), `pick`, `rowRadius`, `header: {src, color, x?}`, `detail: [{src, x?}]`, `step` (text rows naming choices) | Several → choose one ({id.1}) → what it did ({id.2}). With `header.x`/`detail[].x` the pieces keep the product's left alignment; `sel` crossfades the row's real selected state; `header.color` = the selected row's colour (the morph shape) |
| `triptych` | `title` (optional), `subtitle` (optional kicker), `tone` (inherits `theme.mode`), `items: [{label, sub?, badge?, display?, icon? (built-in glyph name or SVG path), color}]` | Three choices/pillars/standards with glowing icon tiles and a moving focus ring synced to `{id.1}`, `{id.2}`, `{id.3}` (or auto-stepped). Pass a built-in glyph name (`shield`, `check`, `eye`, `browser`, `code`, `merge`, `layers`, `lock`, `users`, `sparkles`, `cpu`, `globe`, `gauge`, `terminal`, `file-check`, `zap`, `bot`, `sliders`, `play`, `rocket`) or a custom SVG path — ideal for visually explaining charters, modes, or guarantees without raw screenshots |
| `category` | `title`, `subtitle`, `items: [{label}\|{label, src}]`, `bleed` | A hero number with names or logo tiles around it, most recognizable nearest; `bleed` runs big tiles past every edge while the camera pulls back once |
| `bars` | `title`, `subtitle` (kicker), `tone` (inherits `theme.mode`), `mode: build\|final`, `items: [{label, sub?, value, display, color?}]` | Brand-aware comparison or tier chart (benchmarks, intelligence floors, latencies): builds once smoothly, then locks static |
| `bento` | `tone: dark\|light`, `areas` (CSS grid rows), `items: [{area, kind, label, sub, display, value, values, badge, list, icon, img, video, color, color2}]` | On-brand animated bento. **Never leave boxes as plain text** — visualize every tile with a distinct animated `kind` and on-brand `color`/`color2` matching the app's `tone`: `hero` (brand tile with `video`+`img` or animated orbital rings + `badge` monogram + `list` tags), `gauge` (animated arc dial + count-up `display` + `value` 0..1), `pulse` (animated live signal/cutover trace + `display` + `badge` status pill), `nodes` (animated constellation/edge network with `value` node count + `display`), `bars` (animated mini bar chart from `values[]`), `flow` (animated sequential checklist pipeline from `list[]`), `chips`, `marquee`, `diff`, `search`, `ui`, `icon` |
| `compare` | `title`, `subtitle`, `tone`, `items: [{badge, label, sub, tone: warn\|ok\|neutral, metric, list[], color?}]` (2 items) | Apple split-screen Before / After contrast with warn/ok visual polarity, center VS divider, structured icon rows, and cue-synced `{id.1}` → `{id.2}` reveal |
| `blueprint` | `title`, `subtitle`, `tone`, `areas` (optional CSS grid), `items: [{area?, badge, label, metric?, sub?, list[]?, color?}]` | Apple Silicon schematic die / architecture map: accent-framed grid of named subsystems where `{id.1..N}` illuminates the active block while siblings dim and an animated SVG hairline leader draws to the right-side detail rail |
| `routing` | `title`, `subtitle`, `tone`, `input: {label, sub?, icon?}`, `gate: {label, sub?, icon?}`, `items: [{icon?, label, sub?, badge?, color?}]` | Private Cloud Compute–style decision flow: input node → glowing central gate → 2–3 branching destination cards connected by animated SVG Bezier conduits + traveling data pulse dots |
| `curve` | `title`, `subtitle`, `tone`, `xAxis`, `yAxis`, `callout: {value, label?, x?}`, `items: [{label, featured?, color?, color2?, points: [[x,y],...]}]` | Apple Silicon 2-axis efficiency curve: muted baseline curve draws first, glowing accent hero curve sweeps above it with area glow, and a dotted drop-line highlights the delta callout |
| `layers` | `title`, `subtitle`, `tone`, `items: [{badge?, label, sub?, color?}]` (3–5 layers) | Exploded isometric 3D architecture stack: angled planes separate smoothly vertically and step-highlight in sync with the right-hand spec rail (`{id.1..N}`) |
| `reflow` | `title`, `subtitle`, `tone`, `items: [{icon?, label, sub?, color?, keep?: boolean}]` | WWDC25 grid-to-subset radial narrowing: dense icon grid where on `{id.1}` non-`keep` tiles fly radially off-frame while `keep: true` tiles spring-reflow larger into a centered showcase row |
| `agenda` | `title` or `subtitle`, `tone`, `active?` (static index), `items: [{badge?, label, display? (accent suffix), color?}]` | WWDC24 chapter index stack: centered vertical chapter roadmap where active item sits at 100% prominence while siblings dim to 28% as `{id.1..N}` steps through |
| `rsvp` | `tone`, `items: [{badge?, label, sub?, tone: dark\|light\|accent, color?}]` | Rapid center-locked kinetic verb chain with zero eye movement and alternating dark/light/brand-accent beat polarity |
| `showcase` | `title`, `subtitle`, `layout: left\|right\|dual`, `items: [{img?\|video?, from?, label, sub?, list[]?, badge?, color?}]` | WWDC25 framed UI + side feature label (`left`/`right`), or dual-surface continuity (`layout: "dual"` / 2 items) bridged by an animated handoff beam |
| `matrix` | `title`, `subtitle`, `tone`, `items: [{badge?, label, metric?, sub?, featured?, color?, list[]}]` (3–4 tiers) | Apple-style 3–4 column tier / lineup comparison with ruled spec lists and elevated accent highlight on `featured: true` |
| `strip` | `title`, `subtitle`, `tone`, `items: [{icon?, label, sub?, color?}]` | WWDC25 app-to-app lateral icon slide: edge-masked stage ribbon translating one card pitch per beat (`{id.1..N}`) into center focus |
| `stack` | `items`, `tone`, `ui: {src, target}`, `handoffAt` | Parts become one real UI element (only when the landing is exact) |

### Recap shot layouts

`recap` supports `"layout": "cards"` (default full-frame sequential hero stills) and `"layout": "lineup"` (WWDC25 camera pull-back revealing 3 hero screens fanned side-by-side on the left opposite a stacked bold feature claim list on the right). Both accept auto-collected hero frames or explicit `items: [{src, claim}]`.

Assets are absolute paths. UI pieces are 3x captures shown at 2x (`SC = 2/3`).
