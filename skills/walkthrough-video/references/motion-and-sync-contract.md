# Motion & Sync Contract

This contract governs cursor movement, click feedback, camera focus, and clock sync across
both the web engine (`src/drivers/web.ts`) and the native macOS Swift compositor
(`native/macos/cursor-overlay.swift`).

## Non-negotiable sync rules

1. **Observed timestamps, never estimates.** Pointer arrival (`pointerArriveTime`) and input
   activation (`triggerTime`) are recorded independently on the video clock.
2. **Never use wall-clock process start as `t=0`.** For external overlay compositors,
   calibrate the encoded video clock with an in-frame calibration slate that is trimmed before
   the final take.
3. **Gate publication on failure.** Abort output if opening checks, target resolution,
   post-action assertions, clock anchors, or black-tail/loop checks fail.

## Interaction choreography

Keep every action to one of two readable patterns:

1. **Activate** — glide smoothly to the target and click on arrival.
2. **Point -> beat -> activate** — glide to the target, hold for `0.35–0.65s` so the viewer
   can spot the control before it changes (`attentionDuration` on web; explicit move -> wait
   -> action on native), then activate.

Never place an attention pause *after* the UI has already changed.

## Showcase motion profile

Do not hand-tune cursor physics or zoom keyframes per script. Let the shared `showcase`
profile derive polished motion automatically from recorded telemetry:

- **Pointer travel**: paced at 60Hz along a normalized critically-damped response curve
  (`fluidCursorEase` in `src/drivers/web.ts`) in both the live driver and the compositor.
  Never layer uncompensated post-smoothing over recorded positions — it lags the UI.
- **Cursor sprite** (native overlay): real OS system cursors with true hotspots at
  presentation scale (~4.2% of canvas width), switching with hovered CSS cursor type
  (pointer hand on buttons/links, I-beam on text, resize arrows on splitters) and reverting
  to arrow mid-flight on long travels (>120px).
- **Click feedback**: press dip to 88% with spring rebound on the measured trigger frame,
  followed by a delayed bloom ripple expanding on ease-out-cubic and fading on the mirrored
  curve. Never begins before the measured trigger timestamp.
- **Auto camera zoom**: clicks, scrolls, and targeted hovers cluster into smooth full-frame
  camera zoom regions easing depth and center simultaneously on `cubic-bezier(0.16, 1, 0.3, 1)`
  (never zoom-then-pan). Nearby events (`<= 2.5s` apart, or `<= 4.5s` in the same screen
  neighborhood) share one held shot so dwelling never pumps zoom. Zoom exits completely
  before the loop tail.
- **Seamless loop**: reserve `>= 1.2s` of static rest at the end of a looping take (and
  return the UI near its opening state). The final `0.67s` can smoothly fly the cursor back
  to its opening position (`easeOutQuint`, `0.12s` settle) for jump-free autoplay loops.
