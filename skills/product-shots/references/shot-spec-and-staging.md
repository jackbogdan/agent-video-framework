# Product Shot Spec & Staging Reference

Use this contract when organizing repeatable release or documentation screenshots in any web
project (see `examples/product-shots.example.json`).

## Single-shot CLI usage

```bash
# Target by accessible role + name (JSON target)
avf screenshot http://localhost:3000/settings out/billing-card.png \
  --target '{"role":"region","name":"Billing"}' \
  --padding 0.14 --min-width 480 --min-height 260

# Target by shorthand name
avf screenshot http://localhost:3000/dashboard out/quick-actions.png \
  --target "Quick Actions"

# Target by CSS selector / data-surface (for unlabeled crop regions)
avf screenshot http://localhost:3000/tasks out/board-card.png \
  --selector '[data-surface="board.card"]' --max-width-ratio 0.85
```

## Multi-shot spec JSON fields

### Top-level fields

| Field | Type | Description |
|-------|------|-------------|
| `version` | string | Release or doc version identifier (e.g. `1.4.0`) |
| `baseUrl` | string | Base URL of the running app (overridable via `APP_URL`) |
| `viewport` | `{ width, height }` | Viewport size (default `1440x900`) |
| `deviceScaleFactor` | number | Pixel density (default `2` for retina crispness) |
| `gates` | object | Default quality gate thresholds applied to all shots |
| `shots` | array | Ordered list of shots to capture |

### Per-shot fields

| Field | Required | Description |
|-------|----------|-------------|
| `id` | yes | Kebab-case filename stem (`<id>.png`) |
| `caption` | yes | Alt text / release caption |
| `route` | yes | App route path (e.g. `/settings/billing?demo=1`) |
| `target` | one of target/selector | Semantic target resolved live (preferred) |
| `selector` | one of target/selector | CSS selector for unlabeled layout/crop regions |
| `setup` | no | Setup actions (`click`, `wait`, `waitForSelector`, `type`, `press`, `scroll`) |
| `paddingRatio` | no | Fraction of element size added as padding (default `0.12`) |
| `minWidth` / `minHeight` | no | Minimum clip dimensions after padding |
| `maxViewportWidthRatio` | no | Fail if measured element width >= ratio * viewport |
| `optional` | no | If `true`, failure logs a warning without failing the batch |

## Default quality gates

```json
{
  "minFileBytes": 4000,
  "minElementWidth": 48,
  "minElementHeight": 32,
  "minClipWidth": 160,
  "minClipHeight": 96
}
```

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| Clip covers the entire viewport | Target matched an outer overlay/wrapper; target the inner dialog or add `maxViewportWidthRatio: 0.85` |
| Target ambiguous error | Add `role`, scope with `within`, or add `nth` |
| Empty list captured | Seed demo data or add `setup` actions before capture |
| Loading spinner in frame | Add `waitForSelector` on a hydrated child element |
