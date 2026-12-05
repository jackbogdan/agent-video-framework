import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { CaptionCue } from '../compositor.js';
import { resolveFfmpeg, resolveFfprobe } from '../ffmpeg-path.js';
import type { Film, Rect, Shot } from './film.js';
import type { FilmPlan, PlannedShot } from './plan.js';
import type { VoicedLine } from './voice.js';

const execFileAsync = promisify(execFile);
const STAGE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'stage');

export interface HtmlExportAsset {
  id: string;
  role: 'video' | 'audio' | 'music' | 'font' | 'icon' | 'image' | 'recap';
  label: string;
  bundlePath: string;
  bytes: number;
}

export interface HtmlExportInput {
  film: Film;
  plan: FilmPlan;
  baseDir: string;
  outputDir: string;
  clipsDir: string;
  voiced: VoicedLine[];
  placed: Array<{ at: number; line: VoicedLine }>;
  cues: CaptionCue[];
  subtitleSafeZone: boolean;
  defaultCaptionsOn: boolean;
  music?: { src: string; gainDb?: number; duckDb?: number; fades?: boolean };
  voiceMeta?: { provider: string; voiceId: string; dtype?: string };
  phraseTimesFn: (phrases: string[], alignment: { characters: string[]; startTimes: number[] }, lineStart: number) => number[];
  log?: (line: string) => void;
}

export interface HtmlExportResult {
  dir: string;
  indexPath: string;
  bundlePath: string;
  assets: HtmlExportAsset[];
}

interface HtmlMediaSpec {
  width: number;
  height: number;
  fps?: number;
  videoSrc?: string;
  from?: number;
  src?: string;
}

interface HtmlStageSpec {
  index: number;
  type: Shot['type'];
  backdrop: string;
  duration: number;
  data: Shot;
  window?: PlannedShot['window'];
  hasCursor?: boolean;
  media?: HtmlMediaSpec;
  recap?: Array<{ src: string; claim: string }>;
  wall?: { type: string; data: unknown; duration: number; media?: HtmlMediaSpec; window?: PlannedShot['window']; icon?: string };
  items?: HtmlMediaSpec[];
  detail?: HtmlMediaSpec[];
  header?: HtmlMediaSpec;
  itemsSel?: Array<string | null>;
  itemAt?: number[];
  icons?: Array<string | null>;
  imgs?: Array<HtmlMediaSpec | null>;
  videos?: Array<HtmlMediaSpec | null>;
  icon?: string;
  plate?: string;
  phraseTimes?: number[];
  macro?: Array<HtmlMediaSpec & { crop: Rect; dur: number; pan?: { x?: number; y?: number } }>;
  devices?: Record<string, HtmlMediaSpec>;
}

async function probeDimensions(file: string): Promise<{ width: number; height: number; duration: number }> {
  const { stdout } = await execFileAsync(await resolveFfprobe(), [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file,
  ]);
  const j = JSON.parse(stdout);
  return {
    width: j.streams?.[0]?.width ?? 0,
    height: j.streams?.[0]?.height ?? 0,
    duration: Number(j.format?.duration) || 0,
  };
}

async function extractStill(src: string, at: number, crop: Rect | undefined, outPath: string): Promise<{ width: number; height: number }> {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  if (!/\.(mp4|webm|mov|m4v)$/i.test(src)) {
    fs.copyFileSync(src, outPath);
    const m = await probeDimensions(outPath);
    return { width: m.width, height: m.height };
  }
  let vf: string[] = [];
  if (crop) {
    const normalized = crop.w <= 1 && crop.h <= 1 && crop.x <= 1 && crop.y <= 1;
    const srcMeta = normalized ? await probeDimensions(src) : null;
    const cw = Math.max(2, Math.round(normalized ? crop.w * srcMeta!.width : crop.w));
    const ch = Math.max(2, Math.round(normalized ? crop.h * srcMeta!.height : crop.h));
    const cx = Math.max(0, Math.round(normalized ? crop.x * srcMeta!.width : crop.x));
    const cy = Math.max(0, Math.round(normalized ? crop.y * srcMeta!.height : crop.y));
    vf = ['-vf', `crop=${cw}:${ch}:${cx}:${cy}`];
  }
  await execFileAsync(await resolveFfmpeg(), [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-ss', Math.max(0, at).toFixed(3), '-i', src, '-frames:v', '1', ...vf, '-q:v', '2', outPath,
  ]);
  const m = await probeDimensions(outPath);
  return { width: m.width, height: m.height };
}

function safeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-|-$/g, '') || 'asset';
}

function escapeInlineJson(json: string): string {
  return json.replace(/<\//g, '<\\/').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export async function exportPlayableHtml(input: HtmlExportInput): Promise<HtmlExportResult> {
  const { film, plan, baseDir, outputDir, clipsDir, voiced, placed, cues, subtitleSafeZone, defaultCaptionsOn, music, voiceMeta, phraseTimesFn } = input;
  const log = input.log || (() => {});
  const resolve = (p: string) => (path.isAbsolute(p) ? p : path.resolve(baseDir, p));

  const htmlDir = path.join(outputDir, 'html');
  const assetsDir = path.join(htmlDir, 'assets');
  fs.rmSync(htmlDir, { recursive: true, force: true });
  fs.mkdirSync(assetsDir, { recursive: true });

  const copied = new Map<string, string>();
  const assets: HtmlExportAsset[] = [];
  let seq = 0;

  const stageAsset = (absPath: string, subdir: string, role: HtmlExportAsset['role'], label?: string): string => {
    const key = `${subdir}::${absPath}`;
    const existing = copied.get(key);
    if (existing) return existing;
    const ext = path.extname(absPath);
    const stem = safeName(path.basename(absPath, ext));
    const dir = path.join(assetsDir, subdir);
    fs.mkdirSync(dir, { recursive: true });
    const fileName = `${String(++seq).padStart(2, '0')}-${stem}${ext}`;
    const dest = path.join(dir, fileName);
    fs.copyFileSync(absPath, dest);
    const rel = `./assets/${subdir}/${fileName}`;
    copied.set(key, rel);
    assets.push({
      id: `asset-${seq}`,
      role,
      label: label || path.basename(absPath),
      bundlePath: rel,
      bytes: fs.statSync(dest).size,
    });
    return rel;
  };

  const fps = plan.canvas.fps;
  const stageShots: HtmlStageSpec[] = [];
  const heroes: Array<{ src: string; claim: string }> = [];
  const shotSources: Array<{ index: number; id: string; actId: string; type: string; mechanism: string; assets: string[] }> = [];

  for (const ps of plan.shots) {
    const s = ps.shot;
    const spec: HtmlStageSpec = { index: ps.index, type: s.type, backdrop: ps.backdrop, duration: ps.duration, data: s };
    const usedAssets: string[] = [];

    if ((s.type === 'screen' || s.type === 'presenter' || s.type === 'demo' || s.type === 'clip') && ps.source) {
      const abs = resolve(s.src);
      const rel = stageAsset(abs, 'media', 'video', `${ps.id} (${path.basename(abs)})`);
      usedAssets.push(rel);
      spec.media = {
        width: ps.source.width,
        height: ps.source.height,
        fps,
        videoSrc: rel,
        from: ps.source.from,
      };
      spec.window = ps.window;
      spec.hasCursor = Boolean(ps.cursor?.length);
      if ((s.type === 'screen' || s.type === 'demo' || s.type === 'clip') && s.claim) {
        const heroT = s.heroAt ?? (ps.camera && ps.camera.length > 1 ? ps.camera[ps.camera.length - 1].at + 1.2 : ps.duration / 2);
        const absT = Math.min(ps.source.to - 0.05, ps.source.from + Math.max(0, heroT));
        const heroFile = path.join(assetsDir, 'recap', `hero-${heroes.length + 1}-${safeName(ps.id)}.jpg`);
        await extractStill(abs, absT, undefined, heroFile);
        const heroRel = `./assets/recap/${path.basename(heroFile)}`;
        assets.push({
          id: `asset-${++seq}`,
          role: 'recap',
          label: `${ps.id} hero still`,
          bundlePath: heroRel,
          bytes: fs.statSync(heroFile).size,
        });
        heroes.push({ src: heroRel, claim: s.claim });
      }
    } else if (s.type === 'macro') {
      spec.macro = [];
      for (const it of s.items) {
        const abs = resolve(it.src);
        const m = await probeDimensions(abs);
        const rel = stageAsset(abs, 'media', 'video', `${ps.id} macro (${path.basename(abs)})`);
        usedAssets.push(rel);
        spec.macro.push({
          width: m.width,
          height: m.height,
          fps,
          videoSrc: rel,
          from: it.at,
          crop: it.crop,
          dur: it.dur ?? s.beat ?? 1.2,
          pan: it.pan,
        });
      }
    } else if (s.type === 'endcard' && s.devices) {
      const dev: Record<string, HtmlMediaSpec> = {};
      for (const [k, v] of Object.entries(s.devices)) {
        if (!v) continue;
        const ref = typeof v === 'string' ? { src: v, at: 0 } : v;
        const abs = resolve(ref.src);
        const out = path.join(assetsDir, 'images', `device-${safeName(k)}-${++seq}.png`);
        const img = await extractStill(abs, ref.at ?? 0, undefined, out);
        const rel = `./assets/images/${path.basename(out)}`;
        usedAssets.push(rel);
        assets.push({ id: `asset-${seq}`, role: 'image', label: `device ${k}`, bundlePath: rel, bytes: fs.statSync(out).size });
        dev[k] = { width: img.width, height: img.height, src: rel };
      }
      spec.devices = dev;
    } else if (s.type === 'motion' && (s.template === 'pick' || s.items.some(i => i.src))) {
      const media: HtmlMediaSpec[] = [];
      for (const it of s.items) {
        if (!it.src) continue;
        const abs = resolve(it.src);
        const m = await probeDimensions(abs);
        const rel = stageAsset(abs, 'images', 'image');
        usedAssets.push(rel);
        media.push({ width: m.width, height: m.height, src: rel });
      }
      spec.items = media;
      if (s.items.some(i => i.sel)) {
        spec.itemsSel = s.items.filter(i => i.src).map(i => (i.sel ? stageAsset(resolve(i.sel), 'images', 'image') : null));
      }
      const detail: HtmlMediaSpec[] = [];
      for (const d of s.detail || []) {
        const abs = resolve(d.src);
        const m = await probeDimensions(abs);
        const rel = stageAsset(abs, 'images', 'image');
        usedAssets.push(rel);
        detail.push({ width: m.width, height: m.height, src: rel });
      }
      spec.detail = detail;
      if (s.header) {
        const abs = resolve(s.header.src);
        const m = await probeDimensions(abs);
        const rel = stageAsset(abs, 'images', 'image');
        usedAssets.push(rel);
        spec.header = { width: m.width, height: m.height, src: rel };
      }
    } else if (s.type === 'motion' && s.ui) {
      const abs = resolve(s.ui.src);
      const out = path.join(assetsDir, 'images', `motion-ui-${++seq}.png`);
      const lifted = await extractStill(abs, s.ui.at ?? 0, s.ui.crop, out);
      const rel = `./assets/images/${path.basename(out)}`;
      usedAssets.push(rel);
      assets.push({ id: `asset-${seq}`, role: 'image', label: `${ps.id} UI still`, bundlePath: rel, bytes: fs.statSync(out).size });
      spec.media = { width: lifted.width, height: lifted.height, src: rel };
    } else if (s.type === 'title' && (s.icon || s.plate)) {
      if (s.icon) {
        const rel = stageAsset(resolve(s.icon), 'icons', 'icon', `${ps.id} brand mark`);
        usedAssets.push(rel);
        spec.icon = rel;
      }
      if (s.plate) {
        const rel = stageAsset(resolve(s.plate), 'images', 'image', `${ps.id} plate`);
        usedAssets.push(rel);
        spec.plate = rel;
      }
    } else if (s.type === 'lift') {
      const abs = resolve(s.src);
      const out = path.join(assetsDir, 'images', `lift-${safeName(ps.id)}-${++seq}.png`);
      const lifted = await extractStill(abs, s.at ?? 0, s.crop, out);
      const rel = `./assets/images/${path.basename(out)}`;
      usedAssets.push(rel);
      assets.push({ id: `asset-${seq}`, role: 'image', label: `${ps.id} UI lift`, bundlePath: rel, bytes: fs.statSync(out).size });
      spec.media = { width: lifted.width, height: lifted.height, src: rel };
    } else if (s.type === 'stage') {
      const w = s.wall;
      spec.wall = { type: w.type, data: w, duration: ps.duration };
      if (w.type === 'title' && w.icon) spec.wall.icon = stageAsset(resolve(w.icon), 'icons', 'icon');
      if (w.type === 'lift') {
        const out = path.join(assetsDir, 'images', `wall-lift-${++seq}.png`);
        const lifted = await extractStill(resolve(w.src), w.at ?? 0, w.crop, out);
        const rel = `./assets/images/${path.basename(out)}`;
        usedAssets.push(rel);
        spec.wall.media = { width: lifted.width, height: lifted.height, src: rel };
      } else if (w.type === 'screen') {
        const abs = resolve(w.src);
        const m = await probeDimensions(abs);
        const rel = stageAsset(abs, 'media', 'video');
        usedAssets.push(rel);
        spec.wall.media = { width: m.width, height: m.height, fps, videoSrc: rel, from: w.from ?? 0 };
        spec.wall.window = { x: 0, y: 0, w: plan.canvas.width, h: plan.canvas.height };
      }
    }

    if (s.type === 'motion' && s.items.some(i => i.video)) {
      spec.videos = [];
      for (const i of s.items) {
        if (!i.video) { spec.videos.push(null); continue; }
        const abs = resolve(i.video);
        const m = await probeDimensions(abs);
        const rel = stageAsset(abs, 'media', 'video');
        usedAssets.push(rel);
        spec.videos.push({ width: m.width, height: m.height, fps, videoSrc: rel, from: 0 });
      }
    }
    if (s.type === 'motion' && s.items.some(i => i.icon || i.img)) {
      spec.icons = s.items.map(i => {
        if (!i.icon) return null;
        if (/^[a-z0-9-]+$/i.test(i.icon)) return `glyph:${i.icon.toLowerCase()}`;
        const rel = stageAsset(resolve(i.icon), 'icons', 'icon');
        usedAssets.push(rel);
        return rel;
      });
      spec.imgs = [];
      for (const i of s.items) {
        if (!i.img) { spec.imgs.push(null); continue; }
        const abs = resolve(i.img);
        const m = await probeDimensions(abs);
        const rel = stageAsset(abs, 'images', 'image');
        usedAssets.push(rel);
        spec.imgs.push({ width: m.width, height: m.height, src: rel });
      }
    }

    stageShots.push(spec);
    shotSources.push({
      index: ps.index,
      id: ps.id,
      actId: ps.actId,
      type: s.type === 'motion' ? `motion:${s.template}` : s.type,
      mechanism: describeShotMechanism(s),
      assets: usedAssets,
    });
  }

  for (const spec of stageShots) if (spec.type === 'recap') spec.recap = heroes;
  for (const spec of stageShots) {
    const ps = plan.shots[spec.index];
    if (ps.itemAt) spec.itemAt = ps.itemAt;
    if (spec.type === 'words' && ps.itemAt) spec.phraseTimes = ps.itemAt;
    if (ps.labelAt == null) continue;
    if (spec.type === 'words') {
      const n = (spec.data as { phrases: string[] }).phrases.length;
      spec.phraseTimes = Array.from({ length: n }, (_, i) => ps.labelAt! + i * 1.1);
    } else {
      spec.data = { ...spec.data, labelAt: ps.labelAt } as Shot;
    }
  }
  const voicedByKey = new Map(voiced.map(v => [v.key, v]));
  for (const spec of stageShots) {
    if (spec.type !== 'words' || spec.phraseTimes) continue;
    const ps = plan.shots[spec.index];
    const line = ps.lines[0];
    const v = line && voicedByKey.get(line.key);
    if (!v?.alignment) continue;
    spec.phraseTimes = phraseTimesFn((spec.data as { phrases: string[] }).phrases, v.alignment, line.at - ps.start);
  }

  const fontFaces = (film.theme?.fonts || []).map(f => ({
    ...f,
    src: stageAsset(resolve(f.src), 'fonts', 'font', `${f.family} (${f.weight ?? 400})`),
  }));

  const audioTracks = placed.map(p => {
    const abs = path.join(clipsDir, p.line.file);
    const rel = stageAsset(abs, 'audio', 'audio', `${p.line.key} (${p.line.duration.toFixed(1)}s)`);
    return {
      key: p.line.key,
      at: p.at,
      duration: p.line.duration,
      text: p.line.text,
      src: rel,
    };
  });

  const musicTrack = music && fs.existsSync(music.src)
    ? {
        src: stageAsset(music.src, 'audio', 'music', `music (${path.basename(music.src)})`),
        gainDb: music.gainDb ?? -14,
        duckDb: music.duckDb ?? 6,
      }
    : null;

  const bundle = {
    version: 1,
    title: film.title,
    subtitleSafeZone,
    defaultCaptionsOn,
    voice: voiceMeta || null,
    canvas: plan.canvas,
    theme: { ...film.theme, fonts: fontFaces },
    plan,
    shots: stageShots,
    shotSources,
    audio: audioTracks,
    music: musicTrack,
    cues: cues.map(c => ({ start: c.start, end: c.end, text: c.text })),
    assets,
  };

  fs.copyFileSync(path.join(STAGE_DIR, 'stage.css'), path.join(htmlDir, 'stage.css'));
  fs.copyFileSync(path.join(STAGE_DIR, 'stage.js'), path.join(htmlDir, 'stage.js'));

  const bundlePath = path.join(htmlDir, 'film-bundle.json');
  const bundleJson = JSON.stringify(bundle, null, 2);
  fs.writeFileSync(bundlePath, bundleJson);

  fs.writeFileSync(path.join(htmlDir, 'player.js'), buildPlayerScript());
  const indexPath = path.join(htmlDir, 'index.html');
  fs.writeFileSync(indexPath, buildPlayerHtml(film.title, bundleJson));

  log(`  HTML player: ${indexPath} (${assets.length} stitched assets)`);
  return { dir: htmlDir, indexPath, bundlePath, assets };
}

function describeShotMechanism(s: Shot): string {
  switch (s.type) {
    case 'title': return 'Live HTML/CSS brand typography + SVG mark';
    case 'words': return 'Kinetic word-reveal typography synced to voiceover';
    case 'stat': return 'Animated odometer stat callout (HTML/CSS)';
    case 'screen': return 'Live <video> UI capture + virtual camera zoom + SVG cursor';
    case 'demo': return 'Live <video> UI capture + cue-warped camera + SVG cursor';
    case 'clip': return 'Full-bleed <video> clip (bespoke motion or footage)';
    case 'lift': return 'Cropped UI still elevated over brand backdrop';
    case 'motion': return `Procedural DOM/SVG "${s.template}" motion graphic`;
    case 'recap': return 'Auto-collected hero stills + claims sequence';
    case 'endcard': return 'Closing brand endcard (HTML/CSS)';
    case 'presenter': return 'Full-frame presenter <video> + lower-third';
    case 'wall': return 'Kinetic word wall (HTML/CSS)';
    case 'macro': return 'Panned macro crop <video> montage';
    case 'stage': return '3D perspective stage + live LED wall';
    default: return 'HTML/CSS stage layer';
  }
}

export function buildPlayerHtml(title: string, bundleJson: string): string {
  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23f05336'/%3E%3Cpath d='M12 9l12 7-12 7z' fill='%23fff'/%3E%3C/svg%3E" />
  <title>${safeTitle} — Interactive Code Player</title>
  <link rel="stylesheet" href="./stage.css" />
  <style>
    :root {
      --chrome-bg: #0c0e13;
      --chrome-panel: #131720;
      --chrome-border: rgba(255, 255, 255, 0.1);
      --chrome-ink: #f3f5f8;
      --chrome-muted: #9aa4b5;
      --chrome-accent: #f05336;
    }
    html, body {
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 0;
      background: var(--chrome-bg);
      color: var(--chrome-ink);
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
      overflow: hidden;
    }
    .app {
      display: grid;
      grid-template-columns: 1fr 0px;
      width: 100vw;
      height: 100vh;
      transition: grid-template-columns 0.22s ease;
    }
    .app.inspect-open {
      grid-template-columns: 1fr 370px;
    }
    .theater {
      position: relative;
      display: flex;
      flex-direction: column;
      min-width: 0;
      height: 100vh;
      background: radial-gradient(circle at 50% 40%, #171b26 0%, #090b10 100%);
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 18px;
      background: rgba(12, 14, 19, 0.84);
      border-bottom: 1px solid var(--chrome-border);
      z-index: 30;
      flex: 0 0 auto;
    }
    .topbar-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .live-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(240, 83, 54, 0.16);
      border: 1px solid rgba(240, 83, 54, 0.42);
      color: #ff8a73;
      font-size: 11px;
      font-weight: 650;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .live-dot { width: 6px; height: 6px; border-radius: 50%; background: #ff6b4e; }
    .film-title { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .shot-pill {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11.5px;
      color: var(--chrome-muted);
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid var(--chrome-border);
      padding: 3px 9px;
      border-radius: 6px;
      white-space: nowrap;
    }
    .stage-viewport {
      position: relative;
      flex: 1 1 auto;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      padding: 16px;
      min-height: 0;
    }
    .stage-frame {
      position: relative;
      box-shadow: 0 24px 80px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.08);
      border-radius: 8px;
      overflow: hidden;
      background: #000;
      flex: 0 0 auto;
    }
    .stage-scaler {
      position: absolute;
      left: 0;
      top: 0;
      transform-origin: 0 0;
      width: var(--w);
      height: var(--h);
    }
    #film {
      position: relative;
      width: var(--w);
      height: var(--h);
      overflow: hidden;
    }
    .cc-layer {
      position: absolute;
      left: 6%;
      right: 6%;
      bottom: 4.5%;
      display: flex;
      justify-content: center;
      pointer-events: none;
      z-index: 40;
    }
    .cc-box {
      display: none;
      max-width: 82%;
      padding: 9px 18px;
      border-radius: 10px;
      background: rgba(16, 16, 18, 0.82);
      color: #f8fafc;
      font-size: clamp(14px, 1.55vw, 24px);
      line-height: 1.32;
      text-align: center;
      backdrop-filter: blur(8px);
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
    }
    .cc-box.on { display: block; }
    .start-overlay {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      background: rgba(8, 10, 14, 0.44);
      backdrop-filter: blur(4px);
      z-index: 45;
      cursor: pointer;
      transition: opacity 0.2s ease;
    }
    .start-overlay.hidden { opacity: 0; pointer-events: none; }
    .play-hero {
      width: 78px;
      height: 78px;
      border-radius: 50%;
      border: 1.5px solid rgba(255, 255, 255, 0.35);
      background: rgba(17, 20, 28, 0.86);
      color: #fff;
      display: grid;
      place-items: center;
      font-size: 28px;
      padding-left: 4px;
      cursor: pointer;
      box-shadow: 0 14px 40px rgba(0, 0, 0, 0.55);
      transition: transform 0.15s ease, background 0.15s ease;
    }
    .start-overlay:hover .play-hero { transform: scale(1.06); background: var(--chrome-accent); }
    .start-meta {
      font-size: 13px;
      color: rgba(255, 255, 255, 0.9);
      background: rgba(12, 14, 19, 0.72);
      padding: 6px 14px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.14);
    }
    .controls {
      flex: 0 0 auto;
      padding: 10px 18px 14px;
      background: rgba(12, 14, 19, 0.92);
      border-top: 1px solid var(--chrome-border);
      display: flex;
      flex-direction: column;
      gap: 10px;
      z-index: 30;
    }
    .timeline-wrap {
      position: relative;
      height: 22px;
      display: flex;
      align-items: center;
      cursor: pointer;
      user-select: none;
    }
    .timeline-track {
      position: relative;
      width: 100%;
      height: 10px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.1);
      overflow: hidden;
      display: flex;
      gap: 1.5px;
    }
    .tl-seg {
      height: 100%;
      opacity: 0.42;
      transition: opacity 0.12s ease;
    }
    .tl-seg:hover, .tl-seg.active { opacity: 0.92; }
    .tl-seg.t-title, .tl-seg.t-words, .tl-seg.t-endcard { background: #64748b; }
    .tl-seg.t-screen, .tl-seg.t-demo { background: #3b82f6; }
    .tl-seg.t-clip { background: #f05336; }
    .tl-seg.t-motion { background: #10b981; }
    .tl-seg.t-recap, .tl-seg.t-lift, .tl-seg.t-stat { background: #f59e0b; }
    .tl-playhead {
      position: absolute;
      top: 2px;
      bottom: 2px;
      width: 3px;
      margin-left: -1.5px;
      border-radius: 2px;
      background: #ffffff;
      box-shadow: 0 0 8px rgba(255, 255, 255, 0.85);
      pointer-events: none;
    }
    .tl-tooltip {
      position: absolute;
      bottom: 26px;
      transform: translateX(-50%);
      padding: 4px 9px;
      border-radius: 6px;
      background: #1b202c;
      border: 1px solid rgba(255, 255, 255, 0.14);
      font-size: 11.5px;
      color: #fff;
      white-space: nowrap;
      pointer-events: none;
      display: none;
      z-index: 50;
    }
    .ctrl-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .ctrl-group { display: flex; align-items: center; gap: 8px; }
    button.btn {
      appearance: none;
      border: 1px solid var(--chrome-border);
      background: rgba(255, 255, 255, 0.06);
      color: var(--chrome-ink);
      font-size: 12.5px;
      font-weight: 550;
      padding: 6px 11px;
      border-radius: 7px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    button.btn:hover { background: rgba(255, 255, 255, 0.13); }
    button.btn.primary { background: var(--chrome-accent); border-color: var(--chrome-accent); color: #fff; }
    button.btn.active { background: rgba(59, 130, 246, 0.22); border-color: rgba(59, 130, 246, 0.55); color: #93c5fd; }
    .timecode {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12.5px;
      color: var(--chrome-muted);
      min-width: 112px;
    }
    .inspector {
      background: var(--chrome-panel);
      border-left: 1px solid var(--chrome-border);
      overflow-y: auto;
      overflow-x: hidden;
      display: flex;
      flex-direction: column;
      gap: 14px;
      padding: 16px;
      box-sizing: border-box;
    }
    .app:not(.inspect-open) .inspector { display: none; }
    .ins-section {
      border: 1px solid var(--chrome-border);
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.025);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ins-head {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--chrome-muted);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .kv { display: grid; grid-template-columns: 88px 1fr; gap: 4px 8px; font-size: 12px; }
    .kv .k { color: var(--chrome-muted); }
    .kv .v { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; word-break: break-word; }
    .shot-list { display: flex; flex-direction: column; gap: 4px; max-height: 240px; overflow-y: auto; }
    .shot-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 8px;
      border-radius: 6px;
      font-size: 12px;
      cursor: pointer;
      border: 1px solid transparent;
    }
    .shot-item:hover { background: rgba(255, 255, 255, 0.06); }
    .shot-item.active { background: rgba(240, 83, 54, 0.16); border-color: rgba(240, 83, 54, 0.45); }
    .shot-badge {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10.5px;
      padding: 2px 6px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.08);
      color: #cbd5e1;
    }
    .asset-list { display: flex; flex-direction: column; gap: 5px; max-height: 220px; overflow-y: auto; }
    .asset-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11.5px;
      padding: 4px 6px;
      border-radius: 5px;
      background: rgba(255, 255, 255, 0.03);
    }
    .asset-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .asset-size { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--chrome-muted); flex: 0 0 auto; }
  </style>
</head>
<body>
  <div id="app" class="app">
    <main class="theater">
      <header class="topbar">
        <div class="topbar-left">
          <span class="live-pill"><span class="live-dot"></span>Live Code Render</span>
          <span id="filmTitle" class="film-title">${safeTitle}</span>
        </div>
        <div class="ctrl-group">
          <span id="shotPill" class="shot-pill">Loading…</span>
          <button id="inspectBtn" class="btn" title="Toggle Pipeline Inspector (I)">Inspect Stitch</button>
        </div>
      </header>

      <div id="viewport" class="stage-viewport">
        <div id="stageFrame" class="stage-frame">
          <div id="stageScaler" class="stage-scaler">
            <div id="film"></div>
          </div>
          <div class="cc-layer"><div id="ccBox" class="cc-box"></div></div>
          <div id="startOverlay" class="start-overlay">
            <button id="playHero" class="play-hero" aria-label="Play">&#9654;</button>
            <div id="startMeta" class="start-meta">Click to play live in code</div>
          </div>
        </div>
      </div>

      <footer class="controls">
        <div id="timelineWrap" class="timeline-wrap">
          <div id="timelineTrack" class="timeline-track"></div>
          <div id="playhead" class="tl-playhead" style="left:0%"></div>
          <div id="tlTooltip" class="tl-tooltip"></div>
        </div>
        <div class="ctrl-row">
          <div class="ctrl-group">
            <button id="playBtn" class="btn primary" title="Play / Pause (Space)">Play</button>
            <button id="prevBtn" class="btn" title="Previous Shot ([)">&laquo; Prev</button>
            <button id="nextBtn" class="btn" title="Next Shot (])">Next &raquo;</button>
            <span id="timecode" class="timecode">00:00.0 / 00:00.0</span>
          </div>
          <div class="ctrl-group">
            <button id="speedBtn" class="btn" title="Playback Speed">1x</button>
            <button id="muteBtn" class="btn" title="Mute / Unmute (M)">Audio On</button>
            <button id="ccBtn" class="btn" title="Toggle Subtitles (C)">CC</button>
            <button id="fsBtn" class="btn" title="Fullscreen (F)">Fullscreen</button>
          </div>
        </div>
      </footer>
    </main>

    <aside class="inspector">
      <div class="ins-section">
        <div class="ins-head"><span>Active Shot</span><span id="insShotIdx">—</span></div>
        <div id="insLive" class="kv"></div>
      </div>
      <div class="ins-section">
        <div class="ins-head"><span>Timeline Shots</span><span id="insShotCount">0</span></div>
        <div id="insShotList" class="shot-list"></div>
      </div>
      <div class="ins-section">
        <div class="ins-head"><span>Stitched Assets</span><span id="insAssetCount">0</span></div>
        <div id="insAssetList" class="asset-list"></div>
      </div>
    </aside>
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

  function fmtTime(sec) {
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
    const duration = plan.duration;

    await window.__keynoteInit({
      canvas,
      theme,
      shots,
      subtitleSafeZone: Boolean(bundle.subtitleSafeZone),
    });

    const appEl = document.getElementById('app');
    const viewportEl = document.getElementById('viewport');
    const stageFrameEl = document.getElementById('stageFrame');
    const stageScalerEl = document.getElementById('stageScaler');
    const ccBox = document.getElementById('ccBox');
    const startOverlay = document.getElementById('startOverlay');
    const startMeta = document.getElementById('startMeta');
    const shotPill = document.getElementById('shotPill');
    const playBtn = document.getElementById('playBtn');
    const prevBtn = document.getElementById('prevBtn');
    const nextBtn = document.getElementById('nextBtn');
    const speedBtn = document.getElementById('speedBtn');
    const muteBtn = document.getElementById('muteBtn');
    const ccBtn = document.getElementById('ccBtn');
    const fsBtn = document.getElementById('fsBtn');
    const inspectBtn = document.getElementById('inspectBtn');
    const timecodeEl = document.getElementById('timecode');
    const timelineWrap = document.getElementById('timelineWrap');
    const timelineTrack = document.getElementById('timelineTrack');
    const playhead = document.getElementById('playhead');
    const tlTooltip = document.getElementById('tlTooltip');
    const insShotIdx = document.getElementById('insShotIdx');
    const insLive = document.getElementById('insLive');
    const insShotCount = document.getElementById('insShotCount');
    const insShotList = document.getElementById('insShotList');
    const insAssetCount = document.getElementById('insAssetCount');
    const insAssetList = document.getElementById('insAssetList');

    const voiceInfo = bundle.voice ? (' • ' + bundle.voice.provider + ':' + bundle.voice.voiceId) : '';
    startMeta.textContent = plan.shots.length + ' shots • ' + fmtTime(duration) + voiceInfo + ' • Click to play live in code';

    // Fit 1920x1080 stage cleanly into any viewport
    const fitStage = () => {
      const r = viewportEl.getBoundingClientRect();
      const availW = Math.max(160, r.width - 32);
      const availH = Math.max(90, r.height - 32);
      const scale = Math.min(availW / canvas.width, availH / canvas.height);
      const fw = Math.round(canvas.width * scale);
      const fh = Math.round(canvas.height * scale);
      stageFrameEl.style.width = fw + 'px';
      stageFrameEl.style.height = fh + 'px';
      stageScalerEl.style.transform = 'scale(' + scale + ')';
    };
    new ResizeObserver(fitStage).observe(viewportEl);
    fitStage();

    // Build segmented timeline & shot list
    const segEls = [];
    const shotRowEls = [];
    insShotCount.textContent = String(plan.shots.length);
    plan.shots.forEach((ps, i) => {
      const seg = document.createElement('div');
      seg.className = 'tl-seg t-' + ps.shot.type;
      seg.style.flex = String(Math.max(0.2, ps.duration));
      timelineTrack.appendChild(seg);
      segEls.push(seg);

      const srcMeta = shotSources[i];
      const row = document.createElement('div');
      row.className = 'shot-item';
      row.innerHTML = '<span>' + (i + 1) + '. ' + ps.id + '</span><span class="shot-badge">' + (srcMeta ? srcMeta.type : ps.shot.type) + '</span>';
      row.addEventListener('click', () => seekTo(ps.start + 0.02));
      insShotList.appendChild(row);
      shotRowEls.push(row);
    });

    // Populate asset manifest
    insAssetCount.textContent = String(assets.length);
    for (const a of assets) {
      const row = document.createElement('div');
      row.className = 'asset-row';
      row.innerHTML = '<span class="shot-badge">' + a.role + '</span><span class="asset-name" title="' + a.bundlePath + '">' + a.label + '</span><span class="asset-size">' + fmtBytes(a.bytes) + '</span>';
      insAssetList.appendChild(row);
    }

    // Audio elements for narration + optional music
    const audioEls = (audio || []).map((a) => {
      const el = new Audio(a.src);
      el.preload = 'auto';
      return { ...a, el };
    });
    const musicEl = music ? Object.assign(new Audio(music.src), { preload: 'auto', loop: false }) : null;
    if (musicEl) {
      const baseVol = Math.min(1, Math.pow(10, (music.gainDb ?? -14) / 20));
      musicEl.volume = baseVol;
    }

    let currentTime = 0;
    let playing = false;
    let muted = false;
    let captionsOn = Boolean(bundle.defaultCaptionsOn);
    const speeds = [0.75, 1, 1.25, 1.5];
    let speedIdx = 1;
    let lastRaf = 0;
    let lastActiveIdx = -1;

    const updateButtons = () => {
      playBtn.textContent = playing ? 'Pause' : 'Play';
      muteBtn.textContent = muted ? 'Muted' : 'Audio On';
      ccBtn.classList.toggle('active', captionsOn);
      speedBtn.textContent = speeds[speedIdx] + 'x';
    };
    updateButtons();

    function syncAudio(t, seeking) {
      const rate = speeds[speedIdx];
      let voiceSpeaking = false;
      for (const a of audioEls) {
        const active = playing && !muted && t >= a.at && t < a.at + a.duration - 0.04;
        if (active) {
          voiceSpeaking = true;
          const target = Math.max(0, t - a.at);
          if (a.el.playbackRate !== rate) { try { a.el.playbackRate = rate; } catch {} }
          if (seeking || Math.abs((a.el.currentTime || 0) - target) > 0.22) {
            try { a.el.currentTime = target; } catch {}
          }
          if (a.el.paused) a.el.play().catch(() => {});
        } else if (!a.el.paused) {
          a.el.pause();
        }
      }
      if (musicEl) {
        if (playing && !muted && t < duration) {
          const gainDb = (music.gainDb ?? -14) - (voiceSpeaking ? (music.duckDb ?? 6) : 0);
          musicEl.volume = clamp(Math.pow(10, gainDb / 20), 0, 1);
          if (musicEl.playbackRate !== rate) { try { musicEl.playbackRate = rate; } catch {} }
          if (seeking || Math.abs((musicEl.currentTime || 0) - t) > 0.25) {
            try { musicEl.currentTime = t; } catch {}
          }
          if (musicEl.paused) musicEl.play().catch(() => {});
        } else if (!musicEl.paused) {
          musicEl.pause();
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

      // Chrome HUD
      const pct = duration > 0 ? (clamped / duration) * 100 : 0;
      playhead.style.left = pct.toFixed(3) + '%';
      timecodeEl.textContent = fmtTime(clamped) + ' / ' + fmtTime(duration);

      const topLayer = layers[layers.length - 1];
      const activeIdx = topLayer ? topLayer.index : 0;
      if (activeIdx !== lastActiveIdx) {
        if (lastActiveIdx >= 0) {
          segEls[lastActiveIdx]?.classList.remove('active');
          shotRowEls[lastActiveIdx]?.classList.remove('active');
        }
        segEls[activeIdx]?.classList.add('active');
        shotRowEls[activeIdx]?.classList.add('active');
        lastActiveIdx = activeIdx;
      }
      const ps = plan.shots[activeIdx];
      const meta = shotSources[activeIdx];
      if (ps) {
        shotPill.textContent = (activeIdx + 1) + '/' + plan.shots.length + ' · ' + ps.id + ' (' + (meta ? meta.type : ps.shot.type) + ')';
        if (appEl.classList.contains('inspect-open')) {
          insShotIdx.textContent = '#' + (activeIdx + 1) + ' / ' + plan.shots.length;
          const cam = topLayer?.camera ? ('z=' + topLayer.camera.z.toFixed(2) + ' (' + Math.round(topLayer.camera.cx) + ',' + Math.round(topLayer.camera.cy) + ')') : 'static';
          const cur = topLayer?.cursor && topLayer.cursor.opacity > 0.05 ? ('(' + Math.round(topLayer.cursor.x) + ',' + Math.round(topLayer.cursor.y) + ')') : 'hidden';
          const spoken = audioEls.find(a => clamped >= a.at && clamped < a.at + a.duration);
          insLive.innerHTML =
            '<span class="k">Shot ID</span><span class="v">' + ps.id + '</span>' +
            '<span class="k">Act</span><span class="v">' + ps.actId + '</span>' +
            '<span class="k">Renderer</span><span class="v">' + (meta ? meta.mechanism : ps.shot.type) + '</span>' +
            '<span class="k">Window</span><span class="v">' + fmtTime(ps.start) + ' – ' + fmtTime(ps.end) + '</span>' +
            '<span class="k">Camera</span><span class="v">' + cam + '</span>' +
            '<span class="k">Cursor</span><span class="v">' + cur + '</span>' +
            '<span class="k">Voice</span><span class="v">' + (spoken ? spoken.key : 'silent') + '</span>';
        }
      }
    }

    function tick(now) {
      if (!playing) return;
      const dt = Math.min(0.1, (now - lastRaf) / 1000) * speeds[speedIdx];
      lastRaf = now;
      currentTime += dt;
      if (currentTime >= duration) {
        currentTime = duration;
        playing = false;
        updateButtons();
        renderAt(duration - 0.01, true);
        startOverlay.classList.remove('hidden');
        return;
      }
      renderAt(currentTime, false);
      requestAnimationFrame(tick);
    }

    function setPlaying(next) {
      if (next && currentTime >= duration - 0.05) currentTime = 0;
      playing = next;
      updateButtons();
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
    }

    function jumpShot(delta) {
      const idx = Math.max(0, lastActiveIdx);
      const nextIdx = clamp(idx + delta, 0, plan.shots.length - 1);
      seekTo(plan.shots[nextIdx].start + 0.02);
    }

    // Event bindings
    startOverlay.addEventListener('click', () => setPlaying(true));
    playBtn.addEventListener('click', () => setPlaying(!playing));
    prevBtn.addEventListener('click', () => jumpShot(-1));
    nextBtn.addEventListener('click', () => jumpShot(1));
    speedBtn.addEventListener('click', () => { speedIdx = (speedIdx + 1) % speeds.length; updateButtons(); renderAt(currentTime, false); });
    muteBtn.addEventListener('click', () => { muted = !muted; updateButtons(); syncAudio(currentTime, false); });
    ccBtn.addEventListener('click', () => { captionsOn = !captionsOn; updateButtons(); renderAt(currentTime, false); });
    inspectBtn.addEventListener('click', () => {
      appEl.classList.toggle('inspect-open');
      inspectBtn.classList.toggle('active', appEl.classList.contains('inspect-open'));
      setTimeout(fitStage, 240);
      renderAt(currentTime, false);
    });
    fsBtn.addEventListener('click', () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
    });

    // Scrubber drag & hover tooltip
    let scrubbing = false;
    const posToTime = (clientX) => {
      const r = timelineWrap.getBoundingClientRect();
      return clamp((clientX - r.left) / Math.max(1, r.width), 0, 1) * duration;
    };
    timelineWrap.addEventListener('pointerdown', (e) => {
      scrubbing = true;
      timelineWrap.setPointerCapture(e.pointerId);
      startOverlay.classList.add('hidden');
      seekTo(posToTime(e.clientX));
    });
    timelineWrap.addEventListener('pointermove', (e) => {
      const t = posToTime(e.clientX);
      const r = timelineWrap.getBoundingClientRect();
      const ps = plan.shots.find(s => t >= s.start && t < s.end) || plan.shots[plan.shots.length - 1];
      if (ps) {
        tlTooltip.textContent = fmtTime(t) + ' · ' + ps.id + ' (' + ps.shot.type + ')';
        tlTooltip.style.left = clamp(e.clientX - r.left, 60, r.width - 60) + 'px';
        tlTooltip.style.display = 'block';
      }
      if (scrubbing) seekTo(t);
    });
    timelineWrap.addEventListener('pointerup', () => { scrubbing = false; });
    timelineWrap.addEventListener('pointerleave', () => { if (!scrubbing) tlTooltip.style.display = 'none'; });

    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
      else if (e.key === 'ArrowRight') seekTo(currentTime + 2);
      else if (e.key === 'ArrowLeft') seekTo(currentTime - 2);
      else if (e.key === ']') jumpShot(1);
      else if (e.key === '[') jumpShot(-1);
      else if (e.key === 'c' || e.key === 'C') ccBtn.click();
      else if (e.key === 'i' || e.key === 'I') inspectBtn.click();
      else if (e.key === 'm' || e.key === 'M') muteBtn.click();
      else if (e.key === 'f' || e.key === 'F') fsBtn.click();
    });

    // Render settled opening frame immediately
    const previewT = Math.min(1.1, Math.max(0.25, (plan.shots[0]?.duration || 2) * 0.55));
    renderAt(previewT, true);
  }

  boot().catch((err) => {
    console.error(err);
    const pill = document.getElementById('shotPill');
    if (pill) pill.textContent = 'Error: ' + (err?.message || err);
  });
})();
`;
}
