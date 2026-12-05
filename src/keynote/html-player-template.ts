function escapeInlineJson(json: string): string {
  return json.replace(/<\//g, '<\\/').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function buildPlayerHtml(title: string, bundleJson: string, accentHex = '#ff0033'): string {
  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23ff0033'/%3E%3Cpath d='M12 9l12 7-12 7z' fill='%23fff'/%3E%3C/svg%3E" />
  <title>${safeTitle}</title>
  <link rel="stylesheet" href="./stage.css" />
  <style>
    :root {
      --yt-bg: #0f0f0f;
      --yt-glass: rgba(20, 20, 24, 0.62);
      --yt-glass-strong: rgba(16, 16, 20, 0.84);
      --yt-glass-hover: rgba(255, 255, 255, 0.16);
      --yt-hairline: rgba(255, 255, 255, 0.14);
      --yt-ink: #f8fafc;
      --yt-muted: rgba(248, 250, 252, 0.72);
      --yt-accent: ${accentHex};
      --yt-accent-glow: color-mix(in srgb, ${accentHex} 55%, transparent);
    }
    * { box-sizing: border-box; }
    html, body {
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 0;
      background: var(--yt-bg);
      color: var(--yt-ink);
      font-family: "Roboto", -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
      overflow: hidden;
      -webkit-font-smoothing: antialiased;
    }

    /* Full-bleed theater container */
    .player-shell {
      position: relative;
      width: 100vw;
      height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background:
        radial-gradient(60% 55% at 50% 48%, color-mix(in srgb, var(--yt-accent) 14%, transparent), transparent 72%),
        #0b0b0d;
      overflow: hidden;
      user-select: none;
    }
    .player-shell.idle-chrome { cursor: none; }

    .stage-frame {
      position: relative;
      background: #000;
      overflow: hidden;
      flex: 0 0 auto;
      box-shadow: 0 28px 90px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.06);
      border-radius: 12px;
    }
    :fullscreen .stage-frame,
    .player-shell.fill-edge .stage-frame {
      border-radius: 0;
      box-shadow: none;
    }

    .stage-scaler {
      position: absolute;
      left: 0;
      top: 0;
      transform-origin: 0 0;
      width: var(--w);
      height: var(--h);
      pointer-events: none;
    }
    #film {
      position: relative;
      width: var(--w);
      height: var(--h);
      overflow: hidden;
    }

    /* Click surface on video */
    .video-hitbox {
      position: absolute;
      inset: 0;
      z-index: 15;
      cursor: pointer;
    }
    .player-shell.idle-chrome .video-hitbox { cursor: none; }

    /* YouTube-style center bezel feedback icon */
    .bezel {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 72px;
      height: 72px;
      margin: -36px 0 0 -36px;
      border-radius: 50%;
      background: rgba(15, 15, 18, 0.62);
      backdrop-filter: blur(18px) saturate(160%);
      -webkit-backdrop-filter: blur(18px) saturate(160%);
      border: 1px solid rgba(255, 255, 255, 0.16);
      display: grid;
      place-items: center;
      color: #fff;
      pointer-events: none;
      opacity: 0;
      transform: scale(0.8);
      z-index: 32;
    }
    .bezel.pop {
      animation: ytBezelPop 0.52s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    @keyframes ytBezelPop {
      0% { opacity: 0.95; transform: scale(0.82); }
      45% { opacity: 0.92; transform: scale(1.06); }
      100% { opacity: 0; transform: scale(1.36); }
    }

    /* Minimal double-tap / J-L skip indicator */
    .skip-pill {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      padding: 10px 18px;
      border-radius: 999px;
      background: rgba(15, 15, 18, 0.64);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      border: 1px solid var(--yt-hairline);
      font-size: 14px;
      font-weight: 600;
      color: #fff;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.18s ease;
      z-index: 32;
    }
    .skip-pill.left { left: 10%; }
    .skip-pill.right { right: 10%; }
    .skip-pill.on { opacity: 1; }

    /* Top floating HUD (auto-hides with controls) */
    .top-scrim {
      position: absolute;
      left: 0;
      right: 0;
      top: 0;
      height: 112px;
      background: linear-gradient(180deg, rgba(0, 0, 0, 0.52) 0%, rgba(0, 0, 0, 0) 100%);
      pointer-events: none;
      z-index: 20;
      transition: opacity 0.25s ease;
    }
    .top-bar {
      position: absolute;
      left: 18px;
      right: 18px;
      top: 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      z-index: 26;
      pointer-events: none;
      transition: opacity 0.25s ease, transform 0.25s ease;
    }
    .top-bar > * { pointer-events: auto; }
    .title-pill {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      max-width: 64%;
      padding: 7px 14px;
      border-radius: 999px;
      background: var(--yt-glass);
      backdrop-filter: blur(22px) saturate(165%);
      -webkit-backdrop-filter: blur(22px) saturate(165%);
      border: 1px solid var(--yt-hairline);
      font-size: 13.5px;
      font-weight: 500;
      color: #fff;
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.24);
    }
    .title-pill span.name {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .live-code-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      font-weight: 650;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: rgba(255, 255, 255, 0.88);
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.11);
      flex: 0 0 auto;
    }
    .live-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--yt-accent);
      box-shadow: 0 0 8px var(--yt-accent);
    }

    /* Special-sauce live telemetry pill (visible when enabled or inspecting) */
    .telemetry-pill {
      display: none;
      align-items: center;
      gap: 8px;
      padding: 7px 13px;
      border-radius: 999px;
      background: var(--yt-glass);
      backdrop-filter: blur(22px) saturate(165%);
      -webkit-backdrop-filter: blur(22px) saturate(165%);
      border: 1px solid var(--yt-hairline);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11.5px;
      color: rgba(255, 255, 255, 0.9);
      white-space: nowrap;
    }
    .telemetry-pill.on { display: inline-flex; }

    /* CC Subtitles layer */
    .cc-layer {
      position: absolute;
      left: 8%;
      right: 8%;
      bottom: 84px;
      display: flex;
      justify-content: center;
      pointer-events: none;
      z-index: 22;
      transition: bottom 0.22s ease;
    }
    .player-shell.idle-chrome .cc-layer { bottom: 26px; }
    .cc-box {
      display: none;
      max-width: 82%;
      padding: 8px 16px;
      border-radius: 8px;
      background: rgba(8, 8, 10, 0.78);
      color: #ffffff;
      font-size: clamp(14px, 1.5vw, 23px);
      font-weight: 450;
      line-height: 1.32;
      text-align: center;
      backdrop-filter: blur(8px);
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.32);
    }
    .cc-box.on { display: block; }

    /* Initial big YouTube-style play button overlay */
    .start-overlay {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      background: radial-gradient(circle at 50% 50%, rgba(0, 0, 0, 0.2) 0%, rgba(0, 0, 0, 0.45) 100%);
      z-index: 35;
      cursor: pointer;
      transition: opacity 0.22s ease;
    }
    .start-overlay.hidden { opacity: 0; pointer-events: none; }
    .play-hero {
      width: 78px;
      height: 56px;
      border-radius: 16px;
      border: 1px solid rgba(255, 255, 255, 0.22);
      background: rgba(20, 20, 24, 0.76);
      backdrop-filter: blur(20px) saturate(160%);
      -webkit-backdrop-filter: blur(20px) saturate(160%);
      color: #fff;
      display: grid;
      place-items: center;
      cursor: pointer;
      box-shadow: 0 14px 40px rgba(0, 0, 0, 0.5);
      transition: transform 0.16s ease, background 0.16s ease, border-color 0.16s ease;
    }
    .start-overlay:hover .play-hero {
      transform: scale(1.06);
      background: var(--yt-accent);
      border-color: var(--yt-accent);
    }
    .start-meta {
      font-size: 12.5px;
      font-weight: 500;
      color: rgba(255, 255, 255, 0.92);
      background: rgba(16, 16, 20, 0.66);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      padding: 6px 14px;
      border-radius: 999px;
      border: 1px solid var(--yt-hairline);
    }

    /* Bottom scrim + 2025/2026 YouTube Liquid Glass Floating Pills */
    .bottom-scrim {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 148px;
      background: linear-gradient(0deg, rgba(0, 0, 0, 0.72) 0%, rgba(0, 0, 0, 0.22) 55%, rgba(0, 0, 0, 0) 100%);
      pointer-events: none;
      z-index: 20;
      transition: opacity 0.25s ease;
    }
    .yt-controls {
      position: absolute;
      left: 16px;
      right: 16px;
      bottom: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      z-index: 28;
      transition: opacity 0.25s ease, transform 0.25s ease;
    }
    .player-shell.idle-chrome .top-scrim,
    .player-shell.idle-chrome .bottom-scrim,
    .player-shell.idle-chrome .top-bar,
    .player-shell.idle-chrome .yt-controls {
      opacity: 0;
      pointer-events: none;
    }
    .player-shell.idle-chrome .yt-controls { transform: translateY(6px); }
    .player-shell.idle-chrome .top-bar { transform: translateY(-6px); }

    /* Chapter-segmented YouTube Scrubber */
    .scrubber-wrap {
      position: relative;
      height: 18px;
      display: flex;
      align-items: center;
      cursor: pointer;
      padding: 0 2px;
    }
    .scrubber-chapters {
      position: relative;
      width: 100%;
      height: 4px;
      display: flex;
      gap: 3px;
      transition: height 0.14s ease;
    }
    .scrubber-wrap:hover .scrubber-chapters,
    .scrubber-wrap.scrubbing .scrubber-chapters {
      height: 6px;
    }
    .chap-seg {
      position: relative;
      height: 100%;
      background: rgba(255, 255, 255, 0.26);
      border-radius: 99px;
      overflow: hidden;
      transition: transform 0.14s ease;
    }
    .chap-seg:hover { transform: scaleY(1.25); }
    .chap-hover {
      position: absolute;
      inset: 0 auto 0 0;
      width: 0%;
      background: rgba(255, 255, 255, 0.42);
      pointer-events: none;
    }
    .chap-fill {
      position: absolute;
      inset: 0 auto 0 0;
      width: 0%;
      background: linear-gradient(90deg, var(--yt-accent), color-mix(in srgb, var(--yt-accent) 72%, #ff5a79));
      pointer-events: none;
    }
    .scrubber-dot {
      position: absolute;
      top: 50%;
      left: 0%;
      width: 14px;
      height: 14px;
      margin: -7px 0 0 -7px;
      border-radius: 50%;
      background: var(--yt-accent);
      box-shadow: 0 0 12px var(--yt-accent-glow), 0 1px 4px rgba(0, 0, 0, 0.6);
      transform: scale(0);
      transition: transform 0.14s cubic-bezier(0.22, 1, 0.36, 1);
      pointer-events: none;
    }
    .scrubber-wrap:hover .scrubber-dot,
    .scrubber-wrap.scrubbing .scrubber-dot {
      transform: scale(1);
    }
    .scrub-tooltip {
      position: absolute;
      bottom: 24px;
      transform: translateX(-50%);
      padding: 7px 12px;
      border-radius: 10px;
      background: var(--yt-glass-strong);
      backdrop-filter: blur(22px) saturate(165%);
      -webkit-backdrop-filter: blur(22px) saturate(165%);
      border: 1px solid var(--yt-hairline);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
      display: none;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      pointer-events: none;
      white-space: nowrap;
      z-index: 40;
    }
    .scrub-tooltip.on { display: flex; }
    .scrub-tt-chap { font-size: 12px; font-weight: 600; color: #fff; }
    .scrub-tt-meta {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      color: var(--yt-muted);
    }

    /* Floating Glass Pill Bar */
    .pill-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .pill-cluster {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      height: 44px;
      padding: 0 6px;
      border-radius: 999px;
      background: var(--yt-glass);
      backdrop-filter: blur(24px) saturate(170%);
      -webkit-backdrop-filter: blur(24px) saturate(170%);
      border: 1px solid var(--yt-hairline);
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    }
    .icon-btn {
      position: relative;
      appearance: none;
      border: none;
      background: transparent;
      color: #fff;
      width: 36px;
      height: 36px;
      border-radius: 999px;
      display: grid;
      place-items: center;
      cursor: pointer;
      transition: background 0.14s ease, transform 0.1s ease;
    }
    .icon-btn:hover { background: var(--yt-glass-hover); }
    .icon-btn:active { transform: scale(0.93); }
    .icon-btn svg { width: 20px; height: 20px; fill: currentColor; display: block; }
    .icon-btn.cc-active::after {
      content: "";
      position: absolute;
      left: 9px;
      right: 9px;
      bottom: 5px;
      height: 2.5px;
      border-radius: 2px;
      background: var(--yt-accent);
    }
    .icon-btn.pill-active {
      background: color-mix(in srgb, var(--yt-accent) 26%, transparent);
      color: #fff;
    }

    /* Hover-expanding YouTube volume control */
    .vol-group {
      display: inline-flex;
      align-items: center;
    }
    .vol-slider-wrap {
      width: 0;
      overflow: hidden;
      display: flex;
      align-items: center;
      transition: width 0.18s ease, margin 0.18s ease;
    }
    .vol-group:hover .vol-slider-wrap,
    .vol-group:focus-within .vol-slider-wrap {
      width: 68px;
      margin: 0 8px 0 2px;
    }
    input.vol-slider {
      -webkit-appearance: none;
      appearance: none;
      width: 64px;
      height: 4px;
      border-radius: 99px;
      background: rgba(255, 255, 255, 0.28);
      outline: none;
      cursor: pointer;
    }
    input.vol-slider::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #fff;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
    }

    .time-pill {
      padding: 0 10px 0 6px;
      font-size: 13px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: rgba(255, 255, 255, 0.92);
      white-space: nowrap;
    }
    .time-pill .sep { color: rgba(255, 255, 255, 0.45); margin: 0 3px; }
    .time-pill .dur { color: rgba(255, 255, 255, 0.68); }

    .chapter-btn {
      appearance: none;
      border: none;
      background: transparent;
      color: rgba(255, 255, 255, 0.92);
      font-size: 13px;
      font-weight: 500;
      padding: 6px 12px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      max-width: 240px;
      transition: background 0.14s ease;
    }
    .chapter-btn:hover { background: var(--yt-glass-hover); }
    .chapter-btn .ch-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .chapter-btn .ch-chev { opacity: 0.65; font-size: 14px; }

    .stitch-btn {
      appearance: none;
      border: none;
      background: transparent;
      color: rgba(255, 255, 255, 0.92);
      height: 34px;
      padding: 0 11px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.14s ease;
    }
    .stitch-btn:hover { background: var(--yt-glass-hover); }
    .stitch-btn.active {
      background: color-mix(in srgb, var(--yt-accent) 30%, transparent);
      color: #fff;
    }
    .stitch-btn svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }

    /* Frosted YouTube Settings Popover */
    .settings-pop {
      position: absolute;
      right: 16px;
      bottom: 72px;
      width: 256px;
      padding: 8px;
      border-radius: 14px;
      background: var(--yt-glass-strong);
      backdrop-filter: blur(26px) saturate(170%);
      -webkit-backdrop-filter: blur(26px) saturate(170%);
      border: 1px solid var(--yt-hairline);
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.56);
      display: none;
      flex-direction: column;
      gap: 4px;
      z-index: 38;
    }
    .settings-pop.open { display: flex; }
    .pop-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 10px;
      border-radius: 9px;
      font-size: 13px;
      color: #fff;
    }
    .pop-speeds { display: flex; gap: 4px; }
    .spd-chip {
      appearance: none;
      border: 1px solid transparent;
      background: rgba(255, 255, 255, 0.08);
      color: rgba(255, 255, 255, 0.85);
      font-size: 11.5px;
      font-weight: 600;
      padding: 4px 7px;
      border-radius: 7px;
      cursor: pointer;
    }
    .spd-chip:hover { background: rgba(255, 255, 255, 0.16); }
    .spd-chip.active { background: var(--yt-accent); color: #fff; }
    .toggle-btn {
      appearance: none;
      border: 1px solid var(--yt-hairline);
      background: rgba(255, 255, 255, 0.08);
      color: #fff;
      font-size: 11.5px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 999px;
      cursor: pointer;
    }
    .toggle-btn.on { background: var(--yt-accent); border-color: var(--yt-accent); }

    /* Special Sauce Floating Frosted Glass Stitch Drawer */
    .stitch-drawer {
      position: absolute;
      top: 66px;
      right: 16px;
      bottom: 84px;
      width: 356px;
      max-width: calc(100% - 32px);
      border-radius: 16px;
      background: rgba(15, 16, 21, 0.84);
      backdrop-filter: blur(28px) saturate(175%);
      -webkit-backdrop-filter: blur(28px) saturate(175%);
      border: 1px solid var(--yt-hairline);
      box-shadow: 0 22px 64px rgba(0, 0, 0, 0.62);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      z-index: 36;
      opacity: 0;
      transform: translateX(18px) scale(0.98);
      pointer-events: none;
      transition: opacity 0.2s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .stitch-drawer.open {
      opacity: 1;
      transform: translateX(0) scale(1);
      pointer-events: auto;
    }
    .drawer-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 13px 15px;
      border-bottom: 1px solid var(--yt-hairline);
    }
    .drawer-title {
      font-size: 13px;
      font-weight: 650;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .drawer-tabs {
      display: flex;
      gap: 4px;
      padding: 8px 12px 0;
    }
    .drawer-tab {
      flex: 1;
      appearance: none;
      border: 1px solid transparent;
      background: rgba(255, 255, 255, 0.05);
      color: var(--yt-muted);
      font-size: 12px;
      font-weight: 600;
      padding: 7px 8px;
      border-radius: 9px;
      cursor: pointer;
    }
    .drawer-tab.active {
      background: rgba(255, 255, 255, 0.14);
      border-color: var(--yt-hairline);
      color: #fff;
    }
    .drawer-body {
      flex: 1 1 auto;
      overflow-y: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .ins-card {
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 11px;
      background: rgba(255, 255, 255, 0.035);
      padding: 11px;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .ins-label {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--yt-muted);
      display: flex;
      justify-content: space-between;
    }
    .kv { display: grid; grid-template-columns: 78px 1fr; gap: 4px 8px; font-size: 12px; }
    .kv .k { color: var(--yt-muted); }
    .kv .v { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #fff; word-break: break-word; }
    .list-stack { display: flex; flex-direction: column; gap: 4px; }
    .shot-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 9px;
      border-radius: 8px;
      font-size: 12px;
      cursor: pointer;
      border: 1px solid transparent;
      transition: background 0.12s ease;
    }
    .shot-item:hover { background: rgba(255, 255, 255, 0.08); }
    .shot-item.active {
      background: color-mix(in srgb, var(--yt-accent) 22%, transparent);
      border-color: color-mix(in srgb, var(--yt-accent) 55%, transparent);
    }
    .shot-meta-left { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .shot-meta-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 550; }
    .shot-meta-time { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; color: var(--yt-muted); }
    .shot-badge {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10.5px;
      padding: 2px 6px;
      border-radius: 5px;
      background: rgba(255, 255, 255, 0.09);
      color: rgba(255, 255, 255, 0.86);
      flex: 0 0 auto;
    }
    .asset-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11.5px;
      padding: 6px 8px;
      border-radius: 7px;
      background: rgba(255, 255, 255, 0.04);
    }
    .asset-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 1 auto; }
    .asset-size { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--yt-muted); flex: 0 0 auto; }
    .tab-pane { display: none; flex-direction: column; gap: 10px; }
    .tab-pane.active { display: flex; }

    @media (max-width: 720px) {
      .chapter-btn { display: none; }
      .title-pill { max-width: 75%; }
    }
  </style>
</head>
<body>
  <div id="playerShell" class="player-shell">
    <div id="stageFrame" class="stage-frame">
      <div id="stageScaler" class="stage-scaler">
        <div id="film"></div>
      </div>

      <div id="videoHitbox" class="video-hitbox"></div>

      <div id="bezel" class="bezel" aria-hidden="true"></div>
      <div id="skipLeft" class="skip-pill left">−5s</div>
      <div id="skipRight" class="skip-pill right">+5s</div>

      <div class="top-scrim"></div>
      <div class="top-bar">
        <div class="title-pill">
          <span class="live-code-chip"><span class="live-dot"></span>Code Render</span>
          <span id="filmTitle" class="name">${safeTitle}</span>
        </div>
        <div id="telemetryPill" class="telemetry-pill">60fps · DOM/SVG</div>
      </div>

      <div class="cc-layer"><div id="ccBox" class="cc-box"></div></div>

      <div id="startOverlay" class="start-overlay">
        <button id="playHero" class="play-hero" aria-label="Play">
          <svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11.02-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z"/></svg>
        </button>
        <div id="startMeta" class="start-meta">Click to play live in code</div>
      </div>

      <div class="bottom-scrim"></div>
      <div id="ytControls" class="yt-controls">
        <div id="scrubberWrap" class="scrubber-wrap">
          <div id="scrubberChapters" class="scrubber-chapters"></div>
          <div id="scrubberDot" class="scrubber-dot"></div>
          <div id="scrubTooltip" class="scrub-tooltip">
            <span id="scrubTtChap" class="scrub-tt-chap">Chapter</span>
            <span id="scrubTtMeta" class="scrub-tt-meta">00:00 · shot</span>
          </div>
        </div>

        <div class="pill-row">
          <div class="pill-cluster">
            <button id="playBtn" class="icon-btn" title="Play / Pause (K or Space)" aria-label="Play"></button>
            <button id="nextBtn" class="icon-btn" title="Next Shot (Shift+N or ])" aria-label="Next shot">
              <svg viewBox="0 0 24 24"><path d="M5.5 6.3v11.4a.8.8 0 0 0 1.24.67l8.56-5.7a.8.8 0 0 0 0-1.34L6.74 5.63A.8.8 0 0 0 5.5 6.3zM16.5 6h2v12h-2z"/></svg>
            </button>
            <div class="vol-group">
              <button id="muteBtn" class="icon-btn" title="Mute / Unmute (M)" aria-label="Volume"></button>
              <div class="vol-slider-wrap">
                <input id="volSlider" class="vol-slider" type="range" min="0" max="1" step="0.02" value="1" aria-label="Volume level" />
              </div>
            </div>
            <div class="time-pill">
              <span id="timeCur">0:00</span><span class="sep">/</span><span id="timeDur" class="dur">0:00</span>
            </div>
            <button id="chapterBtn" class="chapter-btn" title="Chapters & Shot Breakdown">
              <span id="chapterName" class="ch-name">Intro</span>
              <span class="ch-chev">&#8250;</span>
            </button>
          </div>

          <div class="pill-cluster">
            <button id="ccBtn" class="icon-btn" title="Subtitles / Closed Captions (C)" aria-label="Captions">
              <svg viewBox="0 0 24 24"><path d="M4 5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2H4zm5.2 9.8c-1.8 0-3-1.2-3-2.8s1.2-2.8 3-2.8c1.1 0 2 .5 2.5 1.3l-1.3.8c-.3-.4-.7-.7-1.2-.7-.9 0-1.5.6-1.5 1.4s.6 1.4 1.5 1.4c.5 0 .9-.3 1.2-.7l1.3.8c-.5.8-1.4 1.3-2.5 1.3zm6.6 0c-1.8 0-3-1.2-3-2.8s1.2-2.8 3-2.8c1.1 0 2 .5 2.5 1.3l-1.3.8c-.3-.4-.7-.7-1.2-.7-.9 0-1.5.6-1.5 1.4s.6 1.4 1.5 1.4c.5 0 .9-.3 1.2-.7l1.3.8c-.5.8-1.4 1.3-2.5 1.3z"/></svg>
            </button>
            <button id="settingsBtn" class="icon-btn" title="Settings" aria-label="Settings">
              <svg viewBox="0 0 24 24"><path d="M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65a.5.5 0 0 0 .12-.64l-2-3.46a.5.5 0 0 0-.61-.22l-2.49 1a7.3 7.3 0 0 0-1.69-.98l-.38-2.65A.49.49 0 0 0 14 2h-4a.49.49 0 0 0-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1a.5.5 0 0 0-.61.22l-2 3.46a.49.49 0 0 0 .12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65a.5.5 0 0 0-.12.64l2 3.46a.5.5 0 0 0 .61.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.05.24.25.42.49.42h4c.24 0 .44-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1a.5.5 0 0 0 .61-.22l2-3.46a.5.5 0 0 0-.12-.64l-2.11-1.65zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"/></svg>
            </button>
            <button id="inspectBtn" class="stitch-btn" title="Inspect How Assets Stitch Together (I)">
              <svg viewBox="0 0 24 24"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>
              <span>Inspect Stitch</span>
            </button>
            <button id="fsBtn" class="icon-btn" title="Fullscreen (F)" aria-label="Fullscreen">
              <svg viewBox="0 0 24 24"><path d="M5 5h5v2H7v3H5V5zm9 0h5v5h-2V7h-3V5zM5 14h2v3h3v2H5v-5zm12 3v-3h2v5h-5v-2h3z"/></svg>
            </button>
          </div>
        </div>
      </div>

      <div id="settingsPop" class="settings-pop">
        <div class="pop-row">
          <span>Playback speed</span>
          <div id="speedChips" class="pop-speeds"></div>
        </div>
        <div class="pop-row">
          <span>Live code HUD</span>
          <button id="hudToggle" class="toggle-btn">Off</button>
        </div>
        <div class="pop-row">
          <span>Subtitles (CC)</span>
          <button id="ccPopToggle" class="toggle-btn">Off</button>
        </div>
      </div>

      <aside id="stitchDrawer" class="stitch-drawer" aria-label="Pipeline & Stitch Inspector">
        <div class="drawer-head">
          <span class="drawer-title"><span class="live-dot"></span>Code Stitch Inspector</span>
          <button id="closeDrawerBtn" class="icon-btn" style="width:28px;height:28px" aria-label="Close">
            <svg viewBox="0 0 24 24" style="width:16px;height:16px"><path d="M18.3 5.7a1 1 0 0 0-1.4 0L12 10.6 7.1 5.7a1 1 0 1 0-1.4 1.4l4.9 4.9-4.9 4.9a1 1 0 1 0 1.4 1.4l4.9-4.9 4.9 4.9a1 1 0 0 0 1.4-1.4L13.4 12l4.9-4.9a1 1 0 0 0 0-1.4z"/></svg>
          </button>
        </div>
        <div class="drawer-tabs">
          <button class="drawer-tab active" data-tab="shots">Shots (<span id="insShotCount">0</span>)</button>
          <button class="drawer-tab" data-tab="assets">Assets (<span id="insAssetCount">0</span>)</button>
        </div>
        <div class="drawer-body">
          <div class="ins-card">
            <div class="ins-label"><span>Live Frame State</span><span id="insShotIdx">—</span></div>
            <div id="insLive" class="kv"></div>
          </div>
          <div id="paneShots" class="tab-pane active">
            <div id="insShotList" class="list-stack"></div>
          </div>
          <div id="paneAssets" class="tab-pane">
            <div id="insAssetList" class="list-stack"></div>
          </div>
        </div>
      </aside>
    </div>
  </div>

  <script id="avf-bundle" type="application/json">${escapeInlineJson(bundleJson)}</script>
  <script src="./stage.js"></script>
  <script src="./player.js"></script>
</body>
</html>
`;
}

export function buildPlayerScript(): string {
  return `(() => {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const round3 = (n) => Math.round(n * 1000) / 1000;
  const smootherstep = (x) => { const c = clamp(x, 0, 1); return c * c * c * (c * (c * 6 - 15) + 10); };

  const ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11.02-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z"/></svg>';
  const ICON_PAUSE = '<svg viewBox="0 0 24 24"><path d="M6.5 5h3.8v14H6.5V5zm7.2 0h3.8v14h-3.8V5z"/></svg>';
  const ICON_VOL_HIGH = '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 4.5V4.5L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';
  const ICON_VOL_MUTE = '<svg viewBox="0 0 24 24"><path d="M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 4.5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73 4.27 3zM12 4.5 9.91 6.59 12 8.68V4.5z"/></svg>';

  function cubicBezier(x1, y1, x2, y2, x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const bx = (s) => 3 * (1 - s) * (1 - s) * s * x1 + 3 * (1 - s) * s * s * x2 + s * s * s;
    const by = (s) => 3 * (1 - s) * (1 - s) * s * y1 + 3 * (1 - s) * s * s * y2 + s * s * s;
    let lo = 0, hi = 1;
    for (let i = 0; i < 32; i++) {
      const mid = (lo + hi) / 2;
      if (bx(mid) < x) lo = mid; else hi = mid;
    }
    return by((lo + hi) / 2);
  }
  const keynoteEase = (x) => cubicBezier(0.4, 0.3, 0.4, 0.9, clamp(x, 0, 1));

  function lerpState(a, b, p) {
    const z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * p);
    const u = Math.abs(b.z - a.z) > 1e-4 ? (1 / a.z - 1 / z) / (1 / a.z - 1 / b.z) : p;
    return { z, cx: a.cx + (b.cx - a.cx) * u, cy: a.cy + (b.cy - a.cy) * u };
  }

  function cameraAt(keys, t) {
    if (!keys || !keys.length) return { z: 1, cx: 0, cy: 0 };
    let prev = keys[0].state;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (t < k.at) return prev;
      const p = k.ease > 0 ? keynoteEase(clamp((t - k.at) / k.ease, 0, 1)) : 1;
      const cur = lerpState(prev, k.state, p);
      const next = keys[i + 1];
      if (!next || t < next.at) return cur;
      prev = k.state;
    }
    return prev;
  }

  function cursorAt(keys, t) {
    if (!keys || !keys.length) return null;
    let x = keys[0].x, y = keys[0].y, pressed = 0, ripple = 0, opacity = 0;
    const IDLE = 0.5, FADE = 0.15;
    for (let i = 1; i < keys.length; i++) {
      const k = keys[i];
      if (t >= k.t) {
        const span = Math.max(0.001, k.arrive - k.t);
        const p = smootherstep(clamp((t - k.t) / span, 0, 1));
        x = keys[i - 1].x + (k.x - keys[i - 1].x) * p;
        y = keys[i - 1].y + (k.y - keys[i - 1].y) * p;
      }
      if (k.press != null) {
        const d = t - k.press;
        if (d > -0.06 && d < 0.22) pressed = Math.max(pressed, d < 0 ? (d + 0.06) / 0.06 : 1 - d / 0.22);
        if (d >= 0 && d < 0.48) ripple = Math.max(ripple, d / 0.48);
      }
      const fadeInStart = k.t - FADE;
      const activeEnd = Math.max(k.arrive, k.press ?? k.arrive);
      const fadeOutStart = activeEnd + IDLE;
      const fadeOutEnd = fadeOutStart + FADE;
      if (t >= fadeInStart && t <= fadeOutEnd) {
        let localOp = 1;
        if (t < k.t) localOp = smootherstep(clamp((t - fadeInStart) / FADE, 0, 1));
        else if (t > fadeOutStart) localOp = 1 - smootherstep(clamp((t - fadeOutStart) / FADE, 0, 1));
        opacity = Math.max(opacity, localOp);
      }
    }
    return { x, y, pressed: round3(pressed), ripple: round3(ripple), opacity: round3(opacity) };
  }

  function warpAt(warp, lt) {
    if (!warp || !warp.length) return lt;
    if (lt <= warp[0][0]) return warp[0][1];
    for (let i = 1; i < warp.length; i++) {
      const [t0, s0] = warp[i - 1], [t1, s1] = warp[i];
      if (lt <= t1) {
        const u = (lt - t0) / Math.max(0.001, t1 - t0);
        return s0 + (s1 - s0) * u;
      }
    }
    return warp[warp.length - 1][1];
  }

  function frameAt(plan, t) {
    const layers = [];
    for (const s of plan.shots) {
      if (t < s.start || t >= s.end) continue;
      const lt = t - s.start;
      const layer = { index: s.index, lt: round3(lt), opacity: 1, scale: 1, blur: 0, dy: 0 };
      const d = (s.transition && s.transition.duration) || 0;
      if (d > 0 && lt < d) {
        const p = smootherstep(lt / d);
        switch (s.transition.type) {
          case 'through': {
            const q = keynoteEase(clamp(lt / (d * 1.8), 0, 1));
            layer.opacity = clamp(lt / (d * 0.45), 0, 1);
            layer.scale = 1.35 - 0.35 * q;
            layer.blur = (1 - q) * 22;
            break;
          }
          case 'dissolve': layer.opacity = p; break;
          case 'blur': layer.opacity = p; layer.blur = (1 - p) * 28; break;
          case 'rise': layer.opacity = p; layer.dy = (1 - p) * 0.06; break;
          case 'zoom': layer.opacity = p; layer.scale = 0.9 + 0.1 * p; break;
        }
      }
      const next = plan.shots[s.index + 1];
      if (next && t >= next.start && ((next.transition && next.transition.duration) || 0) > 0) {
        const p = smootherstep(clamp((t - next.start) / next.transition.duration, 0, 1));
        if (next.transition.type === 'zoom') { layer.scale *= 1 + 0.25 * p; layer.opacity *= 1 - p; }
        if (next.transition.type === 'blur') layer.blur = Math.max(layer.blur, p * 28);
        if (next.transition.type === 'through') {
          const a = clamp((t - next.start) / next.transition.duration, 0, 1);
          const acc = a * a * a;
          layer.scale *= 1 + 7 * acc;
          layer.blur = Math.max(layer.blur, 30 * a * a);
          layer.opacity *= 1 - smootherstep(clamp((a - 0.45) / 0.55, 0, 1));
        }
      }
      const srcLocal = s.warp && s.source ? warpAt(s.warp, lt) - s.source.from : lt;
      if (s.source) layer.sourceTime = round3(clamp(s.source.from + srcLocal, s.source.from, s.source.to));
      if (s.camera && s.window) layer.camera = cameraAt(s.camera, srcLocal + 0.2);
      if (s.cursor) layer.cursor = cursorAt(s.cursor, srcLocal);
      layers.push(layer);
    }
    return layers;
  }

  function fmtYtTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = String(s % 60).padStart(2, '0');
    return m + ':' + r;
  }

  function fmtPrecise(sec) {
    const s = Math.max(0, sec);
    const m = Math.floor(s / 60);
    const r = (s - m * 60).toFixed(1).padStart(4, '0');
    return String(m).padStart(2, '0') + ':' + r;
  }

  function fmtBytes(b) {
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  }

  async function boot() {
    const raw = document.getElementById('avf-bundle')?.textContent;
    const bundle = raw ? JSON.parse(raw) : await fetch('./film-bundle.json').then(r => r.json());
    const { plan, shots, theme, canvas, cues, audio, music, shotSources, assets } = bundle;
    const chapters = bundle.chapters && bundle.chapters.length
      ? bundle.chapters
      : [{ id: 'film', title: bundle.title, start: 0, end: plan.duration }];
    const duration = plan.duration;

    await window.__keynoteInit({
      canvas,
      theme,
      shots,
      subtitleSafeZone: Boolean(bundle.subtitleSafeZone),
    });

    const shellEl = document.getElementById('playerShell');
    const stageFrameEl = document.getElementById('stageFrame');
    const stageScalerEl = document.getElementById('stageScaler');
    const videoHitbox = document.getElementById('videoHitbox');
    const bezelEl = document.getElementById('bezel');
    const skipLeftEl = document.getElementById('skipLeft');
    const skipRightEl = document.getElementById('skipRight');
    const ccBox = document.getElementById('ccBox');
    const startOverlay = document.getElementById('startOverlay');
    const startMeta = document.getElementById('startMeta');
    const telemetryPill = document.getElementById('telemetryPill');
    const playBtn = document.getElementById('playBtn');
    const nextBtn = document.getElementById('nextBtn');
    const muteBtn = document.getElementById('muteBtn');
    const volSlider = document.getElementById('volSlider');
    const timeCurEl = document.getElementById('timeCur');
    const timeDurEl = document.getElementById('timeDur');
    const chapterBtn = document.getElementById('chapterBtn');
    const chapterNameEl = document.getElementById('chapterName');
    const ccBtn = document.getElementById('ccBtn');
    const settingsBtn = document.getElementById('settingsBtn');
    const settingsPop = document.getElementById('settingsPop');
    const speedChipsEl = document.getElementById('speedChips');
    const hudToggle = document.getElementById('hudToggle');
    const ccPopToggle = document.getElementById('ccPopToggle');
    const inspectBtn = document.getElementById('inspectBtn');
    const stitchDrawer = document.getElementById('stitchDrawer');
    const closeDrawerBtn = document.getElementById('closeDrawerBtn');
    const fsBtn = document.getElementById('fsBtn');
    const scrubberWrap = document.getElementById('scrubberWrap');
    const scrubberChapters = document.getElementById('scrubberChapters');
    const scrubberDot = document.getElementById('scrubberDot');
    const scrubTooltip = document.getElementById('scrubTooltip');
    const scrubTtChap = document.getElementById('scrubTtChap');
    const scrubTtMeta = document.getElementById('scrubTtMeta');
    const insShotIdx = document.getElementById('insShotIdx');
    const insLive = document.getElementById('insLive');
    const insShotCount = document.getElementById('insShotCount');
    const insShotList = document.getElementById('insShotList');
    const insAssetCount = document.getElementById('insAssetCount');
    const insAssetList = document.getElementById('insAssetList');

    timeDurEl.textContent = fmtYtTime(duration);
    const voiceInfo = bundle.voice ? (' · ' + bundle.voice.provider + ':' + bundle.voice.voiceId) : '';
    startMeta.textContent = chapters.length + ' chapters · ' + plan.shots.length + ' shots · ' + fmtYtTime(duration) + voiceInfo;

    // Fit 16:9 stage seamlessly into viewport (edge-to-edge in fullscreen or tight margins in window)
    const fitStage = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const fs = Boolean(document.fullscreenElement);
      const pad = fs ? 0 : Math.min(28, Math.round(Math.min(vw, vh) * 0.025));
      const availW = Math.max(320, vw - pad * 2);
      const availH = Math.max(180, vh - pad * 2);
      const scale = Math.min(availW / canvas.width, availH / canvas.height);
      const fw = Math.round(canvas.width * scale);
      const fh = Math.round(canvas.height * scale);
      stageFrameEl.style.width = fw + 'px';
      stageFrameEl.style.height = fh + 'px';
      stageScalerEl.style.transform = 'scale(' + scale + ')';
      shellEl.classList.toggle('fill-edge', fs || (fw >= vw - 4 && fh >= vh - 4));
    };
    window.addEventListener('resize', fitStage);
    document.addEventListener('fullscreenchange', fitStage);
    fitStage();

    // Build YouTube chapter segments along the scrubber
    const chapSegEls = chapters.map((ch) => {
      const seg = document.createElement('div');
      seg.className = 'chap-seg';
      seg.style.flex = String(Math.max(0.5, ch.end - ch.start));
      const hover = document.createElement('div');
      hover.className = 'chap-hover';
      const fill = document.createElement('div');
      fill.className = 'chap-fill';
      seg.appendChild(hover);
      seg.appendChild(fill);
      scrubberChapters.appendChild(seg);
      return { ch, seg, hover, fill };
    });

    // Populate shot list & asset list in floating drawer
    const shotRowEls = [];
    insShotCount.textContent = String(plan.shots.length);
    plan.shots.forEach((ps, i) => {
      const srcMeta = shotSources[i];
      const row = document.createElement('div');
      row.className = 'shot-item';
      row.innerHTML =
        '<div class="shot-meta-left">' +
          '<span class="shot-meta-title">' + (i + 1) + '. ' + ps.id + '</span>' +
          '<span class="shot-meta-time">' + fmtYtTime(ps.start) + ' – ' + fmtYtTime(ps.end) + ' · ' + ps.actId + '</span>' +
        '</div>' +
        '<span class="shot-badge">' + (srcMeta ? srcMeta.type : ps.shot.type) + '</span>';
      row.addEventListener('click', () => {
        startOverlay.classList.add('hidden');
        seekTo(ps.start + 0.02);
      });
      insShotList.appendChild(row);
      shotRowEls.push(row);
    });

    insAssetCount.textContent = String(assets.length);
    for (const a of assets) {
      const row = document.createElement('div');
      row.className = 'asset-row';
      row.innerHTML = '<span class="shot-badge">' + a.role + '</span><span class="asset-name" title="' + a.bundlePath + '">' + a.label + '</span><span class="asset-size">' + fmtBytes(a.bytes) + '</span>';
      insAssetList.appendChild(row);
    }

    // Drawer tabs
    document.querySelectorAll('.drawer-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.drawer-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const which = tab.dataset.tab;
        document.getElementById('paneShots').classList.toggle('active', which === 'shots');
        document.getElementById('paneAssets').classList.toggle('active', which === 'assets');
      });
    });

    // Hardware-clock-slaved, zero-reseek Audio Engine (eliminates per-frame stutter)
    const audioTracks = (audio || []).map((a) => {
      const el = new Audio(a.src);
      el.preload = 'auto';
      try { el.preservesPitch = true; } catch {}
      const track = { ...a, el, state: 'idle' };
      el.addEventListener('ended', () => { track.state = 'ended'; });
      return track;
    });
    const musicEl = music ? Object.assign(new Audio(music.src), { preload: 'auto', loop: false }) : null;
    if (musicEl) { try { musicEl.preservesPitch = true; } catch {} }

    let currentTime = 0;
    let playing = false;
    let muted = false;
    let volume = 1;
    let captionsOn = Boolean(bundle.defaultCaptionsOn);
    let hudOn = false;
    let drawerOpen = false;
    let settingsOpen = false;
    const speeds = [0.75, 1, 1.25, 1.5];
    let speedIdx = 1;
    let lastRaf = 0;
    let lastActiveIdx = -1;
    let idleTimer = null;

    // Build speed chips in settings popover
    const speedChipEls = speeds.map((sp, idx) => {
      const b = document.createElement('button');
      b.className = 'spd-chip' + (idx === speedIdx ? ' active' : '');
      b.textContent = sp + 'x';
      b.addEventListener('click', () => {
        speedIdx = idx;
        applyAudioRateAndVolume();
        updateUiState();
      });
      speedChipsEl.appendChild(b);
      return b;
    });

    function showBezel(iconSvg) {
      bezelEl.innerHTML = iconSvg;
      bezelEl.classList.remove('pop');
      void bezelEl.offsetWidth;
      bezelEl.classList.add('pop');
    }

    let skipTimerL = null, skipTimerR = null;
    function flashSkip(dir) {
      if (dir < 0) {
        skipLeftEl.classList.add('on');
        clearTimeout(skipTimerL);
        skipTimerL = setTimeout(() => skipLeftEl.classList.remove('on'), 480);
      } else {
        skipRightEl.classList.add('on');
        clearTimeout(skipTimerR);
        skipTimerR = setTimeout(() => skipRightEl.classList.remove('on'), 480);
      }
    }

    function wakeChrome() {
      shellEl.classList.remove('idle-chrome');
      clearTimeout(idleTimer);
      if (playing && !drawerOpen && !settingsOpen && !scrubbing) {
        idleTimer = setTimeout(() => {
          if (playing && !drawerOpen && !settingsOpen && !scrubbing) {
            shellEl.classList.add('idle-chrome');
          }
        }, 2500);
      }
    }

    function updateUiState() {
      playBtn.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      muteBtn.innerHTML = (muted || volume <= 0.001) ? ICON_VOL_MUTE : ICON_VOL_HIGH;
      volSlider.value = String(muted ? 0 : volume);
      ccBtn.classList.toggle('cc-active', captionsOn);
      ccPopToggle.textContent = captionsOn ? 'On' : 'Off';
      ccPopToggle.classList.toggle('on', captionsOn);
      hudToggle.textContent = hudOn ? 'On' : 'Off';
      hudToggle.classList.toggle('on', hudOn);
      telemetryPill.classList.toggle('on', hudOn || drawerOpen);
      inspectBtn.classList.toggle('active', drawerOpen);
      stitchDrawer.classList.toggle('open', drawerOpen);
      settingsPop.classList.toggle('open', settingsOpen);
      settingsBtn.classList.toggle('pill-active', settingsOpen);
      speedChipEls.forEach((el, i) => el.classList.toggle('active', i === speedIdx));
      wakeChrome();
    }

    function applyAudioRateAndVolume() {
      const rate = speeds[speedIdx];
      const effVol = muted ? 0 : volume;
      for (const a of audioTracks) {
        a.el.volume = effVol;
        if (Math.abs((a.el.playbackRate || 1) - rate) > 0.01) {
          try { a.el.playbackRate = rate; } catch {}
        }
      }
      if (musicEl) {
        if (Math.abs((musicEl.playbackRate || 1) - rate) > 0.01) {
          try { musicEl.playbackRate = rate; } catch {}
        }
      }
    }

    function stopAllAudio() {
      for (const a of audioTracks) {
        if (!a.el.paused) a.el.pause();
        a.state = 'idle';
      }
      if (musicEl && !musicEl.paused) musicEl.pause();
    }

    // Start/stop clips cleanly — NEVER re-seek a playing clip unless user explicitly scrubbed!
    function syncAudio(t, seeking) {
      const rate = speeds[speedIdx];
      const effVol = muted ? 0 : volume;
      let voiceSpeaking = false;

      for (const a of audioTracks) {
        const endT = a.at + a.duration;
        const inWindow = playing && t >= a.at && t < endT - 0.04;
        if (inWindow) {
          voiceSpeaking = true;
          a.el.volume = effVol;
          if (Math.abs((a.el.playbackRate || 1) - rate) > 0.01) {
            try { a.el.playbackRate = rate; } catch {}
          }
          if (seeking) {
            const target = clamp(t - a.at, 0, Math.max(0, a.duration - 0.05));
            try { a.el.currentTime = target; } catch {}
            a.state = 'starting';
            a.el.play().then(() => { if (playing) a.state = 'playing'; }).catch(() => { a.state = 'idle'; });
          } else if (a.state === 'idle') {
            const target = clamp(t - a.at, 0, Math.max(0, a.duration - 0.05));
            if (Math.abs((a.el.currentTime || 0) - target) > 0.05) {
              try { a.el.currentTime = target; } catch {}
            }
            a.state = 'starting';
            a.el.play().then(() => { if (playing) a.state = 'playing'; }).catch(() => { a.state = 'idle'; });
          }
        } else {
          if (!a.el.paused) a.el.pause();
          if (t < a.at || t >= endT || !playing) a.state = 'idle';
        }
      }

      if (musicEl) {
        if (playing && effVol > 0 && t < duration) {
          const gainDb = (music.gainDb ?? -14) - (voiceSpeaking ? (music.duckDb ?? 6) : 0);
          musicEl.volume = clamp(Math.pow(10, gainDb / 20) * effVol, 0, 1);
          if (Math.abs((musicEl.playbackRate || 1) - rate) > 0.01) {
            try { musicEl.playbackRate = rate; } catch {}
          }
          if (seeking || musicEl.paused) {
            if (seeking || Math.abs((musicEl.currentTime || 0) - t) > 0.45) {
              try { musicEl.currentTime = clamp(t, 0, Math.max(0, (musicEl.duration || duration) - 0.05)); } catch {}
            }
            if (musicEl.paused) musicEl.play().catch(() => {});
          }
        } else if (!musicEl.paused) {
          musicEl.pause();
        }
      }
    }

    function activeChapterAt(t) {
      return chapters.find(c => t >= c.start && t < c.end) || chapters[chapters.length - 1];
    }

    function updateScrubber(t, hoverT = null) {
      const pct = duration > 0 ? clamp((t / duration) * 100, 0, 100) : 0;
      scrubberDot.style.left = pct.toFixed(3) + '%';
      for (const item of chapSegEls) {
        const span = Math.max(0.001, item.ch.end - item.ch.start);
        const fillPct = clamp((t - item.ch.start) / span, 0, 1) * 100;
        item.fill.style.width = fillPct.toFixed(2) + '%';
        if (hoverT != null) {
          const hPct = clamp((hoverT - item.ch.start) / span, 0, 1) * 100;
          item.hover.style.width = hPct.toFixed(2) + '%';
        } else {
          item.hover.style.width = '0%';
        }
      }
    }

    function renderAt(t, seeking = false) {
      const clamped = clamp(t, 0, Math.max(0, duration - 0.001));
      const layers = frameAt(plan, clamped);
      window.__keynoteApply(layers, { playing, playbackRate: speeds[speedIdx], seeking });
      syncAudio(clamped, seeking);

      // Captions
      if (captionsOn && cues && cues.length) {
        const cue = cues.find(c => clamped >= c.start && clamped <= c.end);
        if (cue) {
          ccBox.textContent = cue.text;
          ccBox.classList.add('on');
        } else {
          ccBox.classList.remove('on');
        }
      } else {
        ccBox.classList.remove('on');
      }

      timeCurEl.textContent = fmtYtTime(clamped);
      updateScrubber(clamped);

      const ch = activeChapterAt(clamped);
      if (ch) chapterNameEl.textContent = ch.title;

      const topLayer = layers[layers.length - 1];
      const activeIdx = topLayer ? topLayer.index : 0;
      if (activeIdx !== lastActiveIdx) {
        if (lastActiveIdx >= 0) shotRowEls[lastActiveIdx]?.classList.remove('active');
        shotRowEls[activeIdx]?.classList.add('active');
        lastActiveIdx = activeIdx;
      }

      const ps = plan.shots[activeIdx];
      const meta = shotSources[activeIdx];
      if (ps) {
        if (hudOn || drawerOpen) {
          const camStr = topLayer?.camera ? (' · z=' + topLayer.camera.z.toFixed(2) + 'x') : '';
          telemetryPill.textContent = (activeIdx + 1) + '/' + plan.shots.length + ' · ' + (meta ? meta.type : ps.shot.type) + camStr;
        }
        if (drawerOpen) {
          insShotIdx.textContent = '#' + (activeIdx + 1) + ' / ' + plan.shots.length;
          const cam = topLayer?.camera ? ('z=' + topLayer.camera.z.toFixed(2) + ' (' + Math.round(topLayer.camera.cx) + ',' + Math.round(topLayer.camera.cy) + ')') : 'static';
          const cur = topLayer?.cursor && topLayer.cursor.opacity > 0.05 ? ('(' + Math.round(topLayer.cursor.x) + ',' + Math.round(topLayer.cursor.y) + ')') : 'hidden';
          const spoken = audioTracks.find(a => clamped >= a.at && clamped < a.at + a.duration);
          insLive.innerHTML =
            '<span class="k">Shot</span><span class="v">' + ps.id + '</span>' +
            '<span class="k">Chapter</span><span class="v">' + (ch ? ch.title : ps.actId) + '</span>' +
            '<span class="k">Renderer</span><span class="v">' + (meta ? meta.mechanism : ps.shot.type) + '</span>' +
            '<span class="k">Window</span><span class="v">' + fmtPrecise(ps.start) + ' – ' + fmtPrecise(ps.end) + '</span>' +
            '<span class="k">Camera</span><span class="v">' + cam + '</span>' +
            '<span class="k">Cursor</span><span class="v">' + cur + '</span>' +
            '<span class="k">Voice</span><span class="v">' + (spoken ? spoken.key : 'silent') + '</span>';
        }
      }
    }

    function tick(now) {
      if (!playing) return;
      const dt = Math.min(0.08, Math.max(0, (now - lastRaf) / 1000)) * speeds[speedIdx];
      lastRaf = now;

      // Slave master clock to the active hardware audio element whenever it is cleanly playing!
      const activeAudio = audioTracks.find(
        (a) => a.state === 'playing' && !a.el.paused && !a.el.ended && !a.el.seeking && a.el.readyState >= 3,
      );
      if (activeAudio) {
        const hwTime = activeAudio.at + activeAudio.el.currentTime;
        if (hwTime >= currentTime - 0.15 && hwTime <= currentTime + 0.65) {
          currentTime = hwTime;
        } else {
          currentTime += dt;
        }
      } else {
        currentTime += dt;
      }

      if (currentTime >= duration) {
        currentTime = duration;
        playing = false;
        stopAllAudio();
        updateUiState();
        renderAt(duration - 0.01, true);
        startOverlay.classList.remove('hidden');
        return;
      }
      renderAt(currentTime, false);
      requestAnimationFrame(tick);
    }

    function setPlaying(next, withBezel = false) {
      if (next && currentTime >= duration - 0.05) currentTime = 0;
      playing = next;
      if (withBezel) showBezel(playing ? ICON_PLAY : ICON_PAUSE);
      if (!playing) stopAllAudio();
      updateUiState();
      if (playing) {
        startOverlay.classList.add('hidden');
        lastRaf = performance.now();
        renderAt(currentTime, true);
        requestAnimationFrame(tick);
      } else {
        renderAt(currentTime, true);
      }
    }

    function seekTo(t) {
      currentTime = clamp(t, 0, Math.max(0, duration - 0.01));
      renderAt(currentTime, true);
      wakeChrome();
    }

    function jumpShot(delta) {
      const idx = Math.max(0, lastActiveIdx);
      const nextIdx = clamp(idx + delta, 0, plan.shots.length - 1);
      startOverlay.classList.add('hidden');
      seekTo(plan.shots[nextIdx].start + 0.02);
    }

    // Interactions
    startOverlay.addEventListener('click', () => setPlaying(true, false));
    playBtn.addEventListener('click', () => setPlaying(!playing, false));
    nextBtn.addEventListener('click', () => jumpShot(1));

    // Single click on video toggles play/pause; double click on left/right skips ±5s, center toggles fullscreen
    let clickTimer = null;
    videoHitbox.addEventListener('click', (e) => {
      if (settingsOpen) { settingsOpen = false; updateUiState(); return; }
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => { setPlaying(!playing, true); }, 180);
    });
    videoHitbox.addEventListener('dblclick', (e) => {
      clearTimeout(clickTimer);
      const r = stageFrameEl.getBoundingClientRect();
      const xFrac = (e.clientX - r.left) / Math.max(1, r.width);
      if (xFrac < 0.3) { seekTo(currentTime - 5); flashSkip(-5); }
      else if (xFrac > 0.7) { seekTo(currentTime + 5); flashSkip(5); }
      else { fsBtn.click(); }
    });

    muteBtn.addEventListener('click', () => {
      muted = !muted;
      if (!muted && volume < 0.05) volume = 1;
      applyAudioRateAndVolume();
      updateUiState();
    });
    volSlider.addEventListener('input', () => {
      volume = Number(volSlider.value);
      muted = volume <= 0.001;
      applyAudioRateAndVolume();
      updateUiState();
    });

    ccBtn.addEventListener('click', () => { captionsOn = !captionsOn; updateUiState(); renderAt(currentTime, false); });
    ccPopToggle.addEventListener('click', () => { captionsOn = !captionsOn; updateUiState(); renderAt(currentTime, false); });
    hudToggle.addEventListener('click', () => { hudOn = !hudOn; updateUiState(); renderAt(currentTime, false); });

    settingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      settingsOpen = !settingsOpen;
      updateUiState();
    });
    const toggleDrawer = (open) => {
      drawerOpen = open == null ? !drawerOpen : open;
      if (drawerOpen) settingsOpen = false;
      updateUiState();
      renderAt(currentTime, false);
    };
    inspectBtn.addEventListener('click', () => toggleDrawer());
    chapterBtn.addEventListener('click', () => toggleDrawer(true));
    closeDrawerBtn.addEventListener('click', () => toggleDrawer(false));

    fsBtn.addEventListener('click', () => {
      if (!document.fullscreenElement) shellEl.requestFullscreen?.();
      else document.exitFullscreen?.();
    });

    shellEl.addEventListener('pointermove', wakeChrome);

    // Scrubber drag & frosted preview tooltip
    let scrubbing = false;
    const posToTime = (clientX) => {
      const r = scrubberChapters.getBoundingClientRect();
      return clamp((clientX - r.left) / Math.max(1, r.width), 0, 1) * duration;
    };
    const showScrubPreview = (clientX) => {
      const t = posToTime(clientX);
      const r = scrubberWrap.getBoundingClientRect();
      const ch = activeChapterAt(t);
      const ps = plan.shots.find(s => t >= s.start && t < s.end) || plan.shots[plan.shots.length - 1];
      const meta = ps ? shotSources[ps.index] : null;
      scrubTtChap.textContent = ch ? ch.title : bundle.title;
      scrubTtMeta.textContent = fmtYtTime(t) + (ps ? (' · ' + ps.id + ' (' + (meta ? meta.type : ps.shot.type) + ')') : '');
      scrubTooltip.style.left = clamp(clientX - r.left, 90, r.width - 90) + 'px';
      scrubTooltip.classList.add('on');
      updateScrubber(scrubbing ? t : currentTime, t);
    };

    scrubberWrap.addEventListener('pointerdown', (e) => {
      scrubbing = true;
      scrubberWrap.classList.add('scrubbing');
      scrubberWrap.setPointerCapture(e.pointerId);
      startOverlay.classList.add('hidden');
      seekTo(posToTime(e.clientX));
      showScrubPreview(e.clientX);
    });
    scrubberWrap.addEventListener('pointermove', (e) => {
      if (scrubbing) seekTo(posToTime(e.clientX));
      showScrubPreview(e.clientX);
    });
    scrubberWrap.addEventListener('pointerup', () => {
      scrubbing = false;
      scrubberWrap.classList.remove('scrubbing');
      wakeChrome();
    });
    scrubberWrap.addEventListener('pointerleave', () => {
      if (!scrubbing) {
        scrubTooltip.classList.remove('on');
        updateScrubber(currentTime, null);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.code === 'Space' || e.key === 'k' || e.key === 'K') { e.preventDefault(); setPlaying(!playing, true); }
      else if (e.key === 'ArrowRight' || e.key === 'l' || e.key === 'L') { seekTo(currentTime + 5); flashSkip(5); }
      else if (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') { seekTo(currentTime - 5); flashSkip(-5); }
      else if (e.key === ']' || (e.shiftKey && (e.key === 'N' || e.key === 'n'))) jumpShot(1);
      else if (e.key === '[' || (e.shiftKey && (e.key === 'P' || e.key === 'p'))) jumpShot(-1);
      else if (e.key === 'c' || e.key === 'C') ccBtn.click();
      else if (e.key === 'i' || e.key === 'I') toggleDrawer();
      else if (e.key === 'm' || e.key === 'M') muteBtn.click();
      else if (e.key === 'f' || e.key === 'F') fsBtn.click();
      else if (e.key === 'Escape') { settingsOpen = false; drawerOpen = false; updateUiState(); }
    });

    updateUiState();
    const qs = new URLSearchParams(window.location.search);
    const qTime = Number(qs.get('t'));
    const qPlay = qs.get('autoplay') === '1' || qs.get('play') === '1';
    if (Number.isFinite(qTime) && qTime >= 0) {
      currentTime = clamp(qTime, 0, Math.max(0, plan.duration - 0.01));
      startOverlay.classList.add('hidden');
      renderAt(currentTime, true);
      if (qPlay) setPlaying(true, true);
    } else {
      const previewT = Math.min(1.1, Math.max(0.25, (plan.shots[0]?.duration || 2) * 0.55));
      renderAt(previewT, true);
    }
  }

  boot().catch((err) => {
    console.error(err);
    const meta = document.getElementById('startMeta');
    if (meta) meta.textContent = 'Error: ' + (err?.message || err);
  });
})();
`;
}
