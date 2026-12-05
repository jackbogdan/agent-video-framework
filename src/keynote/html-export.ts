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
import { buildPlayerHtml, buildPlayerScript } from './html-player-template.js';

export { buildPlayerHtml, buildPlayerScript };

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

function buildChapters(film: Film, plan: FilmPlan): Array<{ id: string; title: string; start: number; end: number }> {
  const chapters: Array<{ id: string; title: string; start: number; end: number }> = [];
  for (let ai = 0; ai < film.acts.length; ai++) {
    const act = film.acts[ai];
    const actShots = plan.shots.filter(s => s.actIndex === ai);
    if (!actShots.length) continue;
    const titleShot = actShots.find(s => s.shot.type === 'title');
    const endcardShot = actShots.find(s => s.shot.type === 'endcard');
    const rawTitle = titleShot && titleShot.shot.type === 'title'
      ? titleShot.shot.text
      : endcardShot && endcardShot.shot.type === 'endcard'
        ? endcardShot.shot.title
        : act.id.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    chapters.push({
      id: act.id,
      title: rawTitle,
      start: actShots[0].start,
      end: actShots[actShots.length - 1].end,
    });
  }
  return chapters;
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
        spec.videos.push({ width: m.width, height: m.height, fps, videoSrc: rel, from: i.from ?? 0 });
      }
    }
    if (s.type === 'recap' && s.items?.length) {
      spec.recap = s.items.map((it) => {
        const rel = stageAsset(resolve(it.src), 'recap', 'recap', it.claim);
        usedAssets.push(rel);
        return { src: rel, claim: it.claim };
      });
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

  for (const spec of stageShots) if (spec.type === 'recap' && !spec.recap?.length) spec.recap = heroes;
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

  const chapters = buildChapters(film, plan);

  const bundle = {
    version: 1,
    title: film.title,
    subtitleSafeZone,
    defaultCaptionsOn,
    voice: voiceMeta || null,
    canvas: plan.canvas,
    theme: { ...film.theme, fonts: fontFaces },
    chapters,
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
  const accentHex = film.theme?.accentA || film.theme?.accent || '#ff0033';
  fs.writeFileSync(indexPath, buildPlayerHtml(film.title, bundleJson, accentHex));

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

