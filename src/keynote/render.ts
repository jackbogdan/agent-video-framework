import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, type Browser } from 'playwright';
import { ContentCache, hashObject } from '../cache.js';
import { buildCues, buildSrt, buildVtt, detectEncoder, encoderArgs, renderCaptionOverlays, splitCaptionPhrases, type CaptionCue, type CaptionOverlayItem } from '../compositor.js';
import type { SubtitlePreset, SubtitleThemeConfig } from '../schema.js';
import { resolveFfmpeg, resolveFfprobe } from '../ffmpeg-path.js';
import { remapTimingsToComposed, type Timeline } from '../timeline.js';
import type { ActionTimingEntry } from '../driver.js';
import { resolveTtsProvider, type NarrationManifest, type TtsProvider } from '../tts.js';
import { DEFAULT_KOKORO_VOICE } from '../kokoro.js';
import { voiceLines, type VoicedLine } from './voice.js';
import { exportPlayableHtml } from './html-export.js';
import { parseScript, validateFilm, type Film, type FilmIssue, type PresenterPlate, type Rect, type Shot } from './film.js';
import { actKey, flattenShots, frameAt, MACRO_BEAT, motionSamples, musicEnvelopeExpr, musicWindows, narrationLines, planContinuityIssues, planFilm, takeFromAlignment, type ActTake, type FilmPlan, type LayerState, type MediaFacts, type PlannedShot, type Telemetry } from './plan.js';
import { renderBed, writeWav } from './music.js';

const execFileAsync = promisify(execFile);
const STAGE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'stage');
const ORIGIN = 'https://keynote.local';
const DEFAULT_VOICE = 'P4DhdyNCB4Nl6MA0sL45';

export interface KeynoteOptions {
  narrate?: boolean;
  ttsProvider?: TtsProvider;
  voiceId?: string;
  subtitles?: boolean;
  subtitleTheme?: SubtitlePreset | SubtitleThemeConfig;
  html?: boolean;
  htmlOnly?: boolean;
  preview?: boolean;
  still?: number;
  stills?: number[];
  cacheDir?: string;
  forceSoftware?: boolean;
  log?: (line: string) => void;
}

export interface KeynoteResult {
  status: 'done' | 'invalid';
  issues: FilmIssue[];
  output?: string;
  sheet?: string;
  captions?: string;
  srt?: string;
  html?: string;
  plan?: FilmPlan;
  stages?: { narrateMs: number; framesMs: number; mixMs: number; totalMs: number };
}

interface MediaSpec { width: number; height: number; fps?: number; frameCount?: number; frames?: string; ext?: string; src?: string }

interface StageSpec {
  index: number;
  type: Shot['type'];
  backdrop: string;
  duration: number;
  data: Shot;
  window?: PlannedShot['window'];
  hasCursor?: boolean;
  media?: MediaSpec;
  recap?: Array<{ src: string; claim: string }>;
  wall?: { type: string; data: unknown; duration: number; media?: MediaSpec; window?: PlannedShot['window']; icon?: string };
  items?: MediaSpec[];
  detail?: MediaSpec[];
  header?: MediaSpec;
  itemsSel?: Array<string | null>;
  itemAt?: number[];
  icons?: Array<string | null>;
  imgs?: Array<MediaSpec | null>;
  videos?: Array<MediaSpec | null>;
  icon?: string;
  plate?: string;
  phraseTimes?: number[];
  presenter?: MediaSpec & { side: string; name?: string; role?: string };
  macro?: Array<MediaSpec & { crop: Rect; dur: number; pan?: { x?: number; y?: number } }>;
  devices?: Record<string, MediaSpec>;
}

interface PlacedLine { at: number; line: VoicedLine }

export function phraseTimes(phrases: string[], alignment: { characters: string[]; startTimes: number[] }, lineStart: number): number[] {
  const text = alignment.characters.join('').toLowerCase();
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  let from = 0;
  return phrases.map((p, i) => {
    const needle = norm(p).split(' ').slice(0, 3).join(' ');
    const stripped = text.replace(/[^a-z0-9 ]/g, ' ');
    const idx = stripped.indexOf(needle, from);
    if (idx < 0) return i === 0 ? 0 : NaN;
    from = idx + needle.length;
    return Math.max(0, lineStart + (alignment.startTimes[idx] ?? 0) - 0.05);
  }).map((t, i, all) => (Number.isFinite(t) ? t : (all[i - 1] ?? 0) + 1));
}

function placeLines(plan: FilmPlan, voiced: VoicedLine[]): PlacedLine[] {
  const byKey = new Map(voiced.map(v => [v.key, v]));
  return plan.shots.flatMap(s => s.lines.map(l => ({ at: l.at, line: byKey.get(l.key)! }))).filter(p => p.line);
}

export function loadAndVerifyTelemetry(
  videoPath: string,
  media: MediaFacts,
  explicitBase?: string,
): Telemetry | null {
  const isRaw = /\.raw\.mp4$/i.test(videoPath);
  const base = explicitBase || videoPath.replace(/(\.raw)?\.mp4$/i, '');
  const positions = readJson(`${base}.positions.json`);
  const sync = readJson(`${base}.sync.json`) as { timebase?: string; composedDuration?: number } | null;
  const timeline = readJson(`${base}.timeline.json`) as Timeline | null;
  const rawTimings = readJson(`${base}.raw.timing.json`);
  const defaultTimings = readJson(`${base}.timing.json`);
  const stateLog = readJson(isRaw ? `${base}.raw.state-log.json` : `${base}.state-log.json`) ?? readJson(`${base}.state-log.json`);
  const track = readJson(`${base}.pointer.json`);

  let timings: unknown;
  if (isRaw) {
    if (Array.isArray(rawTimings)) {
      timings = rawTimings;
    } else if (sync?.timebase === 'composed') {
      throw new Error(
        `Telemetry timebase mismatch for ${path.basename(videoPath)}: ${base}.timing.json is in composed time ` +
        `and ${base}.raw.timing.json is missing. Re-record or reference the composed video.`,
      );
    } else {
      timings = defaultTimings;
    }
  } else {
    timings = defaultTimings;
    if (Array.isArray(timings) && timeline && Array.isArray(timeline.segments) && sync?.timebase !== 'composed') {
      timings = remapTimingsToComposed(timeline, timings as ActionTimingEntry[]);
    }
  }

  if (!Array.isArray(positions) || !Array.isArray(timings)) return null;

  for (const p of positions) {
    if (
      typeof p?.x === 'number' && typeof p?.y === 'number'
      && (p.x < -2 || p.y < -2 || p.x > media.width + 2 || p.y > media.height + 2)
    ) {
      throw new Error(
        `Telemetry coordinate mismatch for ${path.basename(videoPath)}: position (${p.x}, ${p.y}) ` +
        `falls outside video dimensions ${media.width}x${media.height}.`,
      );
    }
  }
  for (const t of timings as ActionTimingEntry[]) {
    const check = t.triggerTime ?? t.pointerArriveTime ?? t.startTime;
    if (typeof check === 'number' && check > media.duration + 0.35) {
      throw new Error(
        `Telemetry timebase mismatch for ${path.basename(videoPath)}: action ${t.actionIndex} timestamp ` +
        `(${check.toFixed(3)}s) exceeds video duration (${media.duration.toFixed(3)}s).`,
      );
    }
  }

  return {
    positions,
    timings: timings as ActionTimingEntry[],
    ...(Array.isArray(stateLog) ? { stateLog } : {}),
    ...(Array.isArray(track) ? { track } : {}),
  };
}

export async function renderKeynote(filmPath: string, outputDir: string, opts: KeynoteOptions = {}): Promise<KeynoteResult> {
  const log = opts.log || (() => {});
  const t0 = Date.now();
  const film = JSON.parse(fs.readFileSync(filmPath, 'utf8')) as Film;
  const { ok, issues } = validateFilm(film);
  for (const i of issues) log(`  ${i.level === 'error' ? 'ERROR' : 'STYLE'} ${i.path}: ${i.message}`);
  if (!ok) return { status: 'invalid', issues };

  const baseDir = path.dirname(path.resolve(filmPath));
  const resolve = (p: string) => (path.isAbsolute(p) ? p : path.resolve(baseDir, p));
  fs.mkdirSync(outputDir, { recursive: true });
  const cache = new ContentCache('keynote-frames', { dir: opts.cacheDir });
  const flat = flattenShots(film);

  if (opts.preview) {
    film.canvas = { ...film.canvas, width: Math.round((film.canvas?.width ?? 1920) / 2), height: Math.round((film.canvas?.height ?? 1080) / 2), fps: 15 };
  }
  const fps = film.canvas?.fps ?? 60;

  const media = new Map<number, MediaFacts>();
  const telemetry = new Map<number, Telemetry>();
  for (const [index, { shot }] of flat.entries()) {
    if (shot.type === 'screen' || shot.type === 'presenter' || shot.type === 'lift' || shot.type === 'demo' || shot.type === 'clip') {
      media.set(index, await probe(resolve(shot.src)));
    }
    if ((shot.type === 'screen' || shot.type === 'demo') && shot.telemetry !== false) {
      const videoPath = resolve(shot.src);
      const explicitBase = shot.telemetry ? resolve(shot.telemetry) : undefined;
      const loaded = loadAndVerifyTelemetry(videoPath, media.get(index)!, explicitBase);
      if (loaded) telemetry.set(index, loaded);
    }
  }

  const tN = Date.now();
  const clipsDir = path.join(outputDir, 'narration');
  const clips = new Map<string, number>();
  let voiced: VoicedLine[] = [];
  let voiceMeta: { provider: string; voiceId: string; dtype?: string } | undefined;
  const lines = narrationLines(film);
  if (opts.narrate && lines.length) {
    loadDotEnv(baseDir);
    const provider = resolveTtsProvider(opts.ttsProvider || film.voice?.provider);
    const voiceId = opts.voiceId
      || film.voice?.voiceId
      || (provider === 'kokoro'
        ? process.env.AVF_KOKORO_VOICE || DEFAULT_KOKORO_VOICE
        : process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE);
    voiceMeta = { provider, voiceId, ...(provider === 'kokoro' ? { dtype: film.voice?.dtype || process.env.AVF_KOKORO_DTYPE || 'fp32' } : {}) };
    voiced = await voiceLines(lines, clipsDir, {
      provider,
      voiceId,
      modelId: film.voice?.modelId,
      dtype: film.voice?.dtype,
      settings: film.voice?.settings,
      cache: { dir: opts.cacheDir },
      log,
    });
    for (const v of voiced) if (v.duration > 0) clips.set(v.key, v.duration);
    log(`  Voice (${provider}, ${voiceId}): ${voiced.length} lines (${voiced.filter(v => v.cached).length} cached)`);
  }
  const narrateMs = Date.now() - tN;

  const takes = new Map<number, ActTake>();
  film.acts.forEach((act, ai) => {
    if (act.script == null) return;
    const v = voiced.find(x => x.key === actKey(ai));
    if (v?.alignment && v.duration > 0) takes.set(ai, takeFromAlignment(act.script, v.duration, v.alignment));
  });
  const plan = planFilm(film, { media, telemetry, clips, takes });
  fs.writeFileSync(path.join(outputDir, 'film.plan.json'), JSON.stringify(plan, null, 2));
  for (const ci of planContinuityIssues(plan, film)) {
    issues.push(ci);
    log(`  ⚠ STORY ${ci.path}: ${ci.message}`);
  }
  for (const ps of plan.shots) {
    if (!ps.warp) continue;
    for (let i = 1; i < ps.warp.length; i++) {
      const [t0, s0] = ps.warp[i - 1], [t1, s1] = ps.warp[i];
      const speed = (s1 - s0) / Math.max(0.001, t1 - t0);
      if (speed > 1.6) {
        const msg = `${ps.id}: footage runs ${speed.toFixed(1)}x to reach its anchor at ${t1.toFixed(2)}s; give that moment more words in the script`;
        issues.push({ level: 'style', path: `$.shots.${ps.id}`, message: msg });
        log(`  ⚠ ${msg}`);
      }
    }
  }
  log(`Plan: ${plan.shots.length} shots, ${plan.duration.toFixed(1)}s at ${plan.canvas.width}x${plan.canvas.height}@${fps}`);

  const outBase = path.join(outputDir, slug(film.title));
  const willBurnSubtitles = Boolean(opts.subtitles ?? Boolean(opts.narrate));
  const placed = placeLines(plan, voiced);

  let cues: CaptionCue[] = [];
  if (placed.length) {
    const manifest: NarrationManifest = {
      voiceId: '', modelId: '', segmentGap: 0,
      clips: placed.map((p, i) => ({ index: i, text: p.line.text, duration: p.line.duration, file: p.line.file, timing: 'during' as const, alignment: p.line.alignment })),
    };
    const timeline: Timeline = { segments: [], audio: placed.map((p, i) => ({ clipIndex: i, file: p.line.file, at: p.at, duration: p.line.duration })), totalDuration: plan.duration };
    cues = buildCues(timeline, manifest);
  } else if (opts.subtitles) {
    cues = buildScriptCues(film, plan);
  }

  let captions: string | undefined;
  let srt: string | undefined;
  if (cues.length) {
    captions = `${outBase}.vtt`;
    srt = `${outBase}.srt`;
    fs.writeFileSync(captions, buildVtt(cues));
    fs.writeFileSync(srt, buildSrt(cues));
  }

  let music: { src: string; gainDb?: number; duckDb?: number; envelope?: string; fades?: boolean } | undefined;
  if (film.music?.cues?.length) {
    const bedFile = path.join(outputDir, 'music-cues.wav');
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-t', plan.duration.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo'];
    const parts: string[] = [];
    let k = 1;
    for (const c of film.music.cues) {
      const src = resolve(c.src);
      const m = await probe(src);
      const at = c.at === 'start' ? 0 : c.at === 'end' ? Math.max(0, plan.duration - m.duration - (c.endPad ?? 0)) : c.at;
      args.push('-i', src);
      const ms = Math.round(at * 1000);
      parts.push(`[${k}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${c.gainDb ?? 0}dB,adelay=${ms}|${ms}[c${k}]`);
      k++;
    }
    const ins = Array.from({ length: k - 1 }, (_, i) => `[c${i + 1}]`).join('');
    args.push('-filter_complex', `${parts.join(';')};[0:a]${ins}amix=inputs=${k}:duration=first:normalize=0[bed]`, '-map', '[bed]', '-t', plan.duration.toFixed(3), bedFile);
    await execFileAsync(await resolveFfmpeg(), args, { maxBuffer: 32 * 1024 * 1024 });
    music = { src: bedFile, gainDb: film.music.gainDb ?? -4, duckDb: film.music.duckDb ?? 10, fades: false };
  } else if (film.music?.src) {
    music = { ...film.music, src: resolve(film.music.src) };
  } else if (film.music?.generate) {
    const g = typeof film.music.generate === 'object' ? film.music.generate : {};
    const bedFile = path.join(outputDir, 'music-bed.wav');
    writeWav(bedFile, renderBed({ duration: plan.duration, bpm: g.bpm, seed: g.seed }));
    music = { src: bedFile, gainDb: film.music.gainDb ?? -20, duckDb: film.music.duckDb ?? 4 };
  }
  if (music && !film.music?.cues?.length && (film.music?.mode ?? 'transitions') === 'transitions') {
    music.envelope = musicEnvelopeExpr(musicWindows(film, plan));
    if (film.music?.gainDb == null) music.gainDb = -8;
  }

  let html: string | undefined;
  if (opts.html || opts.htmlOnly) {
    const exported = await exportPlayableHtml({
      film,
      plan,
      baseDir,
      outputDir,
      clipsDir,
      voiced,
      placed,
      cues,
      subtitleSafeZone: willBurnSubtitles,
      defaultCaptionsOn: willBurnSubtitles,
      music,
      voiceMeta,
      phraseTimesFn: phraseTimes,
      log,
    });
    html = exported.indexPath;
  }

  if (opts.htmlOnly) {
    const stages = { narrateMs, framesMs: 0, mixMs: 0, totalMs: Date.now() - t0 };
    fs.writeFileSync(path.join(outputDir, 'keynote-report.json'), JSON.stringify({ html, captions, srt, duration: plan.duration, issues, stages }, null, 2));
    return { status: 'done', issues, captions, srt, html, plan, stages };
  }

  const stageShots: StageSpec[] = [];
  const heroes: Array<{ src: string; claim: string }> = [];
  const sourceDedupe = new Map<number, number[]>();
  const framesFor = async (src: string, from: number, to: number, key?: 'green' | 'none') => {
    const dir = await extractFrames(resolve(src), from, to, fps, cache, log, key);
    const ext = key === 'green' ? '.png' : '.jpg';
    const frameCount = fs.readdirSync(dir).filter(f => f.endsWith(ext)).length;
    return { dir, ext, frameCount };
  };
  const plateSpec = async (plate: PresenterPlate, seconds: number) => {
    const m = await probe(resolve(plate.src));
    const from = plate.from ?? 0;
    const f = await framesFor(plate.src, from, Math.min(m.duration, from + seconds + 0.5), plate.key);
    return { width: m.width, height: m.height, fps, frameCount: f.frameCount, frames: fileUrl(`${f.dir}${path.sep}`), ext: f.ext, side: plate.side || 'left', name: plate.name, role: plate.role };
  };
  for (const ps of plan.shots) {
    const s = ps.shot;
    const spec: StageSpec = { index: ps.index, type: s.type, backdrop: ps.backdrop, duration: ps.duration, data: s };
    if ((s.type === 'screen' || s.type === 'presenter' || s.type === 'demo' || s.type === 'clip') && ps.source) {
      const f = await framesFor(s.src, ps.source.from, ps.source.to);
      spec.media = { width: ps.source.width, height: ps.source.height, fps, frameCount: f.frameCount, frames: fileUrl(`${f.dir}${path.sep}`), ext: f.ext };
      spec.window = ps.window;
      spec.hasCursor = Boolean(ps.cursor?.length);
      if (s.type === 'screen' || s.type === 'clip' || (s.type === 'demo' && !s.presenter)) {
        sourceDedupe.set(ps.index, buildSourceFrameDedupe(f.dir, f.ext, f.frameCount));
      }
      if ((s.type === 'screen' || s.type === 'demo' || s.type === 'clip') && s.claim) {
        const heroT = s.heroAt ?? (ps.camera && ps.camera.length > 1 ? ps.camera[ps.camera.length - 1].at + 1.2 : ps.duration / 2);
        const k = Math.min(f.frameCount - 1, Math.max(0, Math.round(Math.min(heroT, ps.source.to - ps.source.from) * fps)));
        heroes.push({ src: fileUrl(path.join(f.dir, `${String(k + 1).padStart(5, '0')}${f.ext}`)), claim: s.claim });
      }
      if (s.type === 'demo' && s.presenter) spec.presenter = await plateSpec(s.presenter, ps.duration);
    } else if (s.type === 'macro') {
      spec.macro = [];
      for (const it of s.items) {
        const m = await probe(resolve(it.src));
        const dur = it.dur ?? s.beat ?? MACRO_BEAT;
        const f = await framesFor(it.src, it.at, Math.min(m.duration, it.at + dur + 0.3));
        spec.macro.push({ width: m.width, height: m.height, fps, frameCount: f.frameCount, frames: fileUrl(`${f.dir}${path.sep}`), ext: f.ext, crop: it.crop, dur, pan: it.pan });
      }
    } else if (s.type === 'endcard' && s.devices) {
      const dev: Record<string, MediaSpec> = {};
      for (const [k, v] of Object.entries(s.devices)) {
        if (!v) continue;
        const ref = typeof v === 'string' ? { src: v, at: 0 } : v;
        const img = await liftImage(resolve(ref.src), ref.at ?? 0, undefined, cache);
        dev[k] = { width: img.width, height: img.height, src: fileUrl(img.file) };
      }
      spec.devices = dev;
    } else if (s.type === 'motion' && (s.template === 'pick' || s.items.some(i => i.src))) {
      const media: MediaSpec[] = [];
      for (const it of s.items) {
        if (!it.src) continue;
        const m = await probe(resolve(it.src));
        media.push({ width: m.width, height: m.height, src: fileUrl(resolve(it.src)) });
      }
      spec.items = media;
      if (s.items.some(i => i.sel)) spec.itemsSel = s.items.filter(i => i.src).map(i => (i.sel ? fileUrl(resolve(i.sel)) : null));
      const detail: MediaSpec[] = [];
      for (const d of s.detail || []) {
        const m = await probe(resolve(d.src));
        detail.push({ width: m.width, height: m.height, src: fileUrl(resolve(d.src)) });
      }
      spec.detail = detail;
      if (s.header) {
        const m = await probe(resolve(s.header.src));
        spec.header = { width: m.width, height: m.height, src: fileUrl(resolve(s.header.src)) };
      }
    } else if (s.type === 'motion' && s.ui) {
      const lifted = await liftImage(resolve(s.ui.src), s.ui.at ?? 0, s.ui.crop, cache);
      spec.media = { width: lifted.width, height: lifted.height, src: fileUrl(lifted.file) };
    } else if (s.type === 'title' && (s.icon || s.plate)) {
      if (s.icon) spec.icon = fileUrl(resolve(s.icon));
      if (s.plate) spec.plate = fileUrl(resolve(s.plate));
    } else if (s.type === 'lift') {
      const lifted = await liftImage(resolve(s.src), s.at ?? 0, s.crop, cache);
      spec.media = { width: lifted.width, height: lifted.height, src: fileUrl(lifted.file) };
    } else if (s.type === 'stage') {
      const w = s.wall;
      spec.wall = { type: w.type, data: w, duration: ps.duration };
      if (w.type === 'title' && w.icon) spec.wall.icon = fileUrl(resolve(w.icon));
      if (w.type === 'lift') {
        const lifted = await liftImage(resolve(w.src), w.at ?? 0, w.crop, cache);
        spec.wall.media = { width: lifted.width, height: lifted.height, src: fileUrl(lifted.file) };
      } else if (w.type === 'screen') {
        const m = await probe(resolve(w.src));
        const from = w.from ?? 0;
        const f = await framesFor(w.src, from, Math.min(w.to ?? m.duration, m.duration));
        spec.wall.media = { width: m.width, height: m.height, fps, frameCount: f.frameCount, frames: fileUrl(`${f.dir}${path.sep}`), ext: f.ext };
        spec.wall.window = { x: 0, y: 0, w: plan.canvas.width, h: plan.canvas.height };
      }
      if (s.presenter) spec.presenter = await plateSpec(s.presenter, ps.duration);
    }
    if (s.type === 'motion' && s.items.some(i => i.video)) {
      spec.videos = [];
      for (const i of s.items) {
        if (!i.video) { spec.videos.push(null); continue; }
        const m = await probe(resolve(i.video));
        const from = i.from ?? 0;
        const f = await framesFor(i.video, from, Math.min(m.duration, from + ps.duration + 0.5));
        spec.videos.push({ width: m.width, height: m.height, fps, frameCount: f.frameCount, frames: fileUrl(`${f.dir}${path.sep}`), ext: f.ext });
      }
    }
    if (s.type === 'recap' && s.items?.length) {
      spec.recap = s.items.map(it => ({ src: fileUrl(resolve(it.src)), claim: it.claim }));
    }
    if (s.type === 'motion' && s.items.some(i => i.icon || i.img)) {
      spec.icons = s.items.map(i => {
        if (!i.icon) return null;
        if (/^[a-z0-9-]+$/i.test(i.icon)) return `glyph:${i.icon.toLowerCase()}`;
        return fileUrl(resolve(i.icon));
      });
      spec.imgs = [];
      for (const i of s.items) {
        if (!i.img) { spec.imgs.push(null); continue; }
        const m = await probe(resolve(i.img));
        spec.imgs.push({ width: m.width, height: m.height, src: fileUrl(resolve(i.img)) });
      }
    }
    stageShots.push(spec);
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
    spec.phraseTimes = phraseTimes((spec.data as { phrases: string[] }).phrases, v.alignment, line.at - ps.start);
  }
  const fontFaces = (film.theme?.fonts || []).map(f => ({ ...f, src: fileUrl(resolve(f.src)) }));

  const tF = Date.now();
  const stageSource = ['stage.html', 'stage.css', 'stage.js'].map(f => fs.readFileSync(path.join(STAGE_DIR, f), 'utf8')).join('\n');
  const pictureKey = hashObject({ plan, stageShots, theme: film.theme, stageSource, preview: Boolean(opts.preview), willBurnSubtitles, v: 5 });
  const picturePath = path.join(outputDir, `${slug(film.title)}.picture.mp4`);
  const pictureKeyPath = `${picturePath}.key`;
  const reusePicture = opts.still == null && !opts.stills?.length && fs.existsSync(picturePath)
    && fs.existsSync(pictureKeyPath) && fs.readFileSync(pictureKeyPath, 'utf8') === pictureKey;
  if (reusePicture) log('  Picture unchanged: reusing rendered frames');
  const browser = reusePicture ? null : await launch();
  let videoOnly = reusePicture ? picturePath : '';
  if (browser) try {
    const page = await browser.newPage({ viewport: { width: plan.canvas.width, height: plan.canvas.height }, deviceScaleFactor: 1 });
    await page.route(`${ORIGIN}/**`, async route => {
      const url = new URL(route.request().url());
      const file = url.pathname.startsWith('/file/')
        ? decodeURIComponent(url.pathname.slice('/file/'.length))
        : path.join(STAGE_DIR, path.basename(url.pathname) || 'stage.html');
      if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: 'missing' });
      await route.fulfill({ body: fs.readFileSync(file), contentType: contentType(file) });
    });
    await page.goto(`${ORIGIN}/stage.html`);
    await page.evaluate(spec => (window as unknown as { __keynoteInit: (s: unknown) => Promise<boolean> }).__keynoteInit(spec), {
      canvas: plan.canvas,
      theme: { ...film.theme, fonts: fontFaces },
      shots: stageShots,
      subtitleSafeZone: willBurnSubtitles,
    });
    const cdp = await page.context().newCDPSession(page);
    const capture = async (format: 'jpeg' | 'png') => {
      const r = await cdp.send('Page.captureScreenshot', { format, quality: format === 'jpeg' ? 96 : undefined, optimizeForSpeed: true });
      return Buffer.from(r.data, 'base64');
    };
    const applyLayers = (layers: LayerState[]) => page.evaluate(l => (window as unknown as { __keynoteApply: (x: unknown) => Promise<boolean> }).__keynoteApply(l), layers);
    const apply = (t: number) => applyLayers(frameAt(plan, t));

    const textIssues: string[] = [];
    for (const ps of plan.shots) {
      await apply(ps.start + Math.min(ps.duration * 0.6, ps.duration - 0.05));
      textIssues.push(...await page.evaluate(() => (window as unknown as { __keynoteTextIssues: () => string[] }).__keynoteTextIssues()));
    }
    if (textIssues.length) throw new Error(`text is clipped or off-frame:\n  ${[...new Set(textIssues)].join('\n  ')}`);

    if (opts.stills?.length) {
      const outs: string[] = [];
      for (const t of opts.stills) {
        await apply(t);
        const out = `${outBase}.still-${t.toFixed(2)}.png`;
        fs.writeFileSync(out, await capture('png'));
        outs.push(out);
      }
      return { status: 'done', issues, output: outs.join('\n'), plan };
    }
    if (opts.still != null) {
      await apply(opts.still);
      const out = `${outBase}.still-${opts.still.toFixed(2)}.png`;
      fs.writeFileSync(out, await capture('png'));
      return { status: 'done', issues, output: out, plan };
    }

    videoOnly = picturePath;
    const K = opts.preview ? 1 : (fps >= 50 ? 2 : 4);
    const blurChain = K > 1 ? ['-vf', `tmix=frames=${K},select='not(mod(n+1\\,${K}))',setpts=N/(${fps}*TB)`] : [];
    const pictureEncode = opts.preview
      ? encoderArgs('libx264', { crf: 26, preset: 'veryfast', gop: 150 })
      : willBurnSubtitles
        // Visually lossless fast intermediate for downstream caption burn
        ? encoderArgs('libx264', { crf: 20, preset: 'fast', gop: 300 })
        // Stream-copied straight into final MP4 when no captions are burned
        : encoderArgs('libx264', { crf: 23, preset: 'medium', gop: 300, maxrate: '4500k', bufsize: '9000k' });
    const ff = spawn(await resolveFfmpeg(), [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'image2pipe', '-framerate', String(fps * K), '-c:v', 'mjpeg', '-i', '-',
      ...blurChain,
      ...pictureEncode,
      '-r', String(fps), videoOnly,
    ], { stdio: ['pipe', 'ignore', 'pipe'] });
    let ffErr = '';
    ff.stderr.on('data', d => { ffErr += d; });
    const ffDone = new Promise<void>((res, rej) => ff.on('close', code => (code === 0 ? res() : rej(new Error(`ffmpeg frame encode failed: ${ffErr.slice(-800)}`)))));

    const total = Math.round(plan.duration * fps);
    const write = async (buf: Buffer) => { if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r)); };
    let blurred = 0;
    let reused = 0;
    let prevKey: string | null = null;
    let prevBuf: Buffer | null = null;
    for (let f = 0; f < total; f++) {
      const t = f / fps;
      const samples = K > 1 ? Math.min(K, motionSamples(plan, t, K)) : 1;
      if (samples <= 1) {
        const layers = frameAt(plan, t);
        const key = frameStaticKey(plan, layers, sourceDedupe);
        let buf: Buffer;
        if (key != null && key === prevKey && prevBuf != null) {
          buf = prevBuf;
          reused++;
        } else {
          await applyLayers(layers);
          buf = await capture('jpeg');
          prevKey = key;
          prevBuf = buf;
        }
        for (let k = 0; k < K; k++) await write(buf);
      } else {
        prevKey = null;
        prevBuf = null;
        blurred++;
        for (let k = 0; k < K; k++) {
          await apply(t + ((k + 0.5) / K - 0.5) * (0.5 / fps));
          await write(await capture('jpeg'));
        }
      }
      if (f % (fps * 5) === 0) log(`  frame ${f}/${total}`);
    }
    log(`  motion blur on ${blurred}/${total} frames; reused ${reused}/${total} static frames`);
    ff.stdin.end();
    await ffDone;
    fs.writeFileSync(pictureKeyPath, pictureKey);
  } finally {
    await browser.close();
  }
  const framesMs = Date.now() - tF;

  const tM = Date.now();
  const output = `${outBase}.mp4`;

  const wantSubtitles = willBurnSubtitles && cues.length > 0;
  const subTmpDir = `${outBase}.caption-cards`;
  let subtitleOverlays: { items: CaptionOverlayItem[]; marginBottom: number } | undefined;
  try {
    if (wantSubtitles) {
      subtitleOverlays = await renderCaptionOverlays(cues, 'subtitles', subTmpDir, plan.canvas, opts.subtitleTheme);
    }
    const encoder = await detectEncoder(opts.forceSoftware);
    await mix(videoOnly, plan, placed, clipsDir, music, output, subtitleOverlays, encoder);
  } finally {
    fs.rmSync(subTmpDir, { recursive: true, force: true });
  }
  const sheet = `${outBase}.sheet.jpg`;
  await contactSheet(output, plan.duration, sheet);
  const mixMs = Date.now() - tM;

  const stages = { narrateMs, framesMs, mixMs, totalMs: Date.now() - t0 };
  fs.writeFileSync(path.join(outputDir, 'keynote-report.json'), JSON.stringify({ output, captions, srt, html, duration: plan.duration, issues, stages }, null, 2));
  return { status: 'done', issues, output, sheet, captions, srt, html, plan, stages };
}

function buildScriptCues(film: Film, plan: FilmPlan): CaptionCue[] {
  const cues: CaptionCue[] = [];
  const pushSpan = (text: string, start: number, end: number) => {
    const clean = text.trim();
    if (!clean || end - start < 0.25) return;
    const chunks = splitCaptionPhrases(clean);
    const totalWords = chunks.reduce((s, c) => s + c.split(/\s+/).length, 0);
    let cursor = start;
    const span = end - start;
    for (const chunk of chunks) {
      const share = (chunk.split(/\s+/).length / Math.max(1, totalWords)) * span;
      cues.push({
        start: Math.round(cursor * 1000) / 1000,
        end: Math.round(Math.min(end, cursor + share) * 1000) / 1000,
        text: chunk,
        words: [],
      });
      cursor += share;
    }
  };

  for (let ai = 0; ai < film.acts.length; ai++) {
    const act = film.acts[ai];
    const actShots = plan.shots.filter(s => s.actIndex === ai);
    if (!actShots.length) continue;

    if (act.script) {
      const parsed = parseScript(act.script);
      const cutCues = parsed.cues.filter(c => c.kind === 'cut');
      if (cutCues.length) {
        for (let ci = 0; ci < cutCues.length; ci++) {
          const cue = cutCues[ci];
          const nextChar = ci + 1 < cutCues.length ? cutCues[ci + 1].char : parsed.text.length;
          const segmentText = parsed.text.slice(cue.char, nextChar).trim();
          const shot = actShots.find(s => s.id === cue.ref || s.shot.id === cue.ref);
          if (shot && segmentText) {
            pushSpan(segmentText, shot.start + 0.15, Math.max(shot.start + 0.4, shot.end - 0.15));
          }
        }
        continue;
      }
      pushSpan(parsed.text, actShots[0].start + 0.15, actShots[actShots.length - 1].end - 0.15);
      continue;
    }

    for (const s of actShots) {
      if (s.shot.say) {
        pushSpan(s.shot.say, s.start + 0.15, Math.max(s.start + 0.4, s.end - 0.15));
      }
    }
  }
  return cues.sort((a, b) => a.start - b.start);
}

async function mix(
  video: string,
  plan: FilmPlan,
  placed: PlacedLine[],
  clipsDir: string,
  music: { src: string; gainDb?: number; duckDb?: number; envelope?: string; fades?: boolean } | undefined,
  output: string,
  overlays?: { items: CaptionOverlayItem[]; marginBottom: number },
  encoder = 'libx264',
): Promise<void> {
  const inputs = ['-i', video];
  const filters: string[] = [];
  let n = 1;

  let videoMap = '0:v';
  const hasOverlays = Boolean(overlays && overlays.items.length > 0);
  if (hasOverlays && overlays) {
    let cur = '[0:v]';
    overlays.items.forEach((item, idx) => {
      const inputIdx = n++;
      inputs.push('-i', item.file);
      const next = idx === overlays.items.length - 1 ? '[vsub]' : `[vsub_${idx}]`;
      filters.push(
        `${cur}[${inputIdx}:v]overlay=x=(W-w)/2:y=H-h-${overlays.marginBottom}:repeatlast=1:` +
        `enable='between(t,${item.start.toFixed(3)},${item.end.toFixed(3)})'${next}`,
      );
      cur = next;
    });
    videoMap = '[vsub]';
  }

  const voices: string[] = [];
  for (const p of placed) {
    inputs.push('-i', path.join(clipsDir, p.line.file));
    const ms = Math.round(p.at * 1000);
    filters.push(`[${n}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay=${ms}|${ms}[v${n}]`);
    voices.push(`[v${n}]`);
    n++;
  }
  const dur = plan.duration.toFixed(3);
  inputs.push('-f', 'lavfi', '-t', dur, '-i', 'anullsrc=r=48000:cl=stereo');
  const silence = `[${n++}:a]`;
  const voiceBus = voices.length ? '[voice]' : silence;
  if (voices.length) filters.push(`${voices.join('')}${silence}amix=inputs=${voices.length + 1}:duration=longest:normalize=0[voice]`);

  let bus = voiceBus;
  if (music) {
    inputs.push('-stream_loop', '-1', '-i', music.src);
    const m = n++;
    const fadeOut = Math.max(0, plan.duration - 2.5).toFixed(3);
    filters.push(`[${m}:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:${dur},volume=${music.gainDb ?? -6}dB${music.envelope ? `,volume=eval=frame:volume='${music.envelope}'` : ''}${music.fades === false ? '' : `,afade=t=in:d=1.2,afade=t=out:st=${fadeOut}:d=2.5`}[bed]`);
    if (voices.length) {
      const ratio = Math.min(20, Math.max(1.5, Math.abs(music.duckDb ?? 10) / 1.5));
      filters.push(`[voice]asplit=2[vmix][vkey]`);
      filters.push(`[bed][vkey]sidechaincompress=threshold=0.03:ratio=${ratio}:attack=40:release=450[ducked]`);
      filters.push(`[vmix][ducked]amix=inputs=2:duration=first:normalize=0[pre]`);
    } else {
      filters.push(`${voiceBus}[bed]amix=inputs=2:duration=first:normalize=0[pre]`);
    }
    bus = '[pre]';
  }
  filters.push(`${bus}loudnorm=I=-16:TP=-1:LRA=7,aresample=48000[aout]`);

  const runMix = async (enc: string) => {
    const isPreview = plan.canvas.width <= 960;
    const vEncode = hasOverlays
      ? encoderArgs('libx264', isPreview
          ? { crf: 26, preset: 'veryfast', gop: 150 }
          : { crf: 23, preset: 'medium', gop: 300, maxrate: '4500k', bufsize: '9000k' })
      : ['-c:v', 'copy', '-movflags', '+faststart'];
    await execFileAsync(await resolveFfmpeg(), [
      '-y', '-hide_banner', '-loglevel', 'error',
      ...inputs,
      '-filter_complex', filters.join(';'),
      '-map', videoMap, '-map', '[aout]',
      ...vEncode, '-c:a', 'aac', '-b:a', '128k', '-t', dur,
      output,
    ], { maxBuffer: 32 * 1024 * 1024 });
  };

  try {
    await runMix(encoder);
  } catch (err) {
    if (hasOverlays && encoder === 'h264_videotoolbox') {
      await runMix('libx264');
      return;
    }
    throw err;
  }
}

export function buildSourceFrameDedupe(dir: string, ext: string, frameCount: number): number[] {
  const canonical: number[] = new Array(frameCount);
  let prevBuf: Buffer | null = null;
  let prevCanon = 0;
  for (let i = 0; i < frameCount; i++) {
    const file = path.join(dir, `${String(i + 1).padStart(5, '0')}${ext}`);
    try {
      const buf = fs.readFileSync(file);
      if (prevBuf && buf.length === prevBuf.length && buf.equals(prevBuf)) {
        canonical[i] = prevCanon;
      } else {
        canonical[i] = i;
        prevCanon = i;
        prevBuf = buf;
      }
    } catch {
      canonical[i] = i;
      prevCanon = i;
      prevBuf = null;
    }
  }
  return canonical;
}

export function shotSettleTime(shot: Shot, itemAt?: number[]): number | null {
  const cueTail = itemAt && itemAt.length > 0 ? Math.max(...itemAt) + 1.4 : 0;
  switch (shot.type) {
    case 'title': return 2.2;
    case 'stat': return shot.steps?.length ? null : 2.0;
    case 'lift': return 1.5;
    case 'endcard': return 2.0;
    case 'screen':
    case 'clip':
      return 0;
    case 'demo':
      return shot.presenter ? null : 0;
    case 'motion': {
      if (shot.template === 'diagram') return Math.max(0.7 + shot.items.length * 0.52 + 1.0, cueTail);
      if (shot.template === 'bars') return Math.max(0.6 + shot.items.length * 0.3 + 1.2, cueTail);
      if (shot.template === 'bento') {
        if (shot.items.some(it => it.kind === 'marquee' || it.kind === 'search' || it.video)) return null;
        return Math.max(0.4 + shot.items.length * 0.14 + 1.6, cueTail);
      }
      return null;
    }
    default:
      return null;
  }
}

export function frameStaticKey(
  plan: FilmPlan,
  layers: LayerState[],
  sourceDedupe: Map<number, number[]>,
): string | null {
  if (layers.length === 0) return 'empty';
  const parts: string[] = [];
  for (const layer of layers) {
    if (
      layer.opacity < 0.999
      || Math.abs(layer.scale - 1) > 0.0005
      || layer.blur > 0.05
      || Math.abs(layer.dy) > 0.0005
    ) {
      return null;
    }
    const ps = plan.shots[layer.index];
    if (!ps) return null;
    const settleAt = shotSettleTime(ps.shot, ps.itemAt);
    if (settleAt == null || layer.lt < settleAt) return null;

    let key = String(layer.index);
    if (ps.source) {
      const dedupe = sourceDedupe.get(layer.index);
      const rawIdx = Math.max(0, Math.round(((layer.sourceTime ?? ps.source.from) - ps.source.from) * plan.canvas.fps));
      const clampedIdx = dedupe && dedupe.length > 0 ? Math.min(rawIdx, dedupe.length - 1) : rawIdx;
      const canon = dedupe ? (dedupe[clampedIdx] ?? clampedIdx) : clampedIdx;
      key += `@f${canon}`;
    }
    if (layer.camera) {
      key += `@c${layer.camera.z.toFixed(4)},${layer.camera.cx.toFixed(2)},${layer.camera.cy.toFixed(2)}`;
    }
    if (layer.cursor) {
      if (layer.cursor.opacity <= 0.001) {
        key += '@p0';
      } else {
        key += `@p${layer.cursor.x.toFixed(1)},${layer.cursor.y.toFixed(1)},${layer.cursor.pressed.toFixed(3)},${layer.cursor.ripple.toFixed(3)},${layer.cursor.opacity.toFixed(3)}`;
      }
    }
    parts.push(key);
  }
  return parts.join('|');
}

async function extractFrames(src: string, from: number, to: number, fps: number, cache: ContentCache, log: (l: string) => void, chroma?: 'green' | 'none'): Promise<string> {
  const st = fs.statSync(src);
  const key = hashObject({ src, size: st.size, mtime: st.mtimeMs, from, to, fps, chroma: chroma || null, v: 2 });
  const dir = path.join(cache.root, key);
  if (fs.existsSync(path.join(dir, '.done'))) return dir;
  fs.mkdirSync(dir, { recursive: true });
  log(`  frames: ${path.basename(src)} [${from.toFixed(2)}–${to.toFixed(2)}s]`);
  await execFileAsync(await resolveFfmpeg(), [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', src, '-ss', from.toFixed(3), '-to', to.toFixed(3),
    ...(chroma === 'green'
      ? ['-vf', `fps=${fps},chromakey=0x00d000:0.18:0.08,despill=green,format=rgba`, path.join(dir, '%05d.png')]
      : ['-vf', `fps=${fps}`, '-q:v', '2', path.join(dir, '%05d.jpg')]),
  ]);
  fs.writeFileSync(path.join(dir, '.done'), '');
  return dir;
}

async function liftImage(src: string, at: number, crop: Rect | undefined, cache: ContentCache): Promise<{ file: string; width: number; height: number }> {
  if (!/\.(mp4|webm|mov|m4v)$/i.test(src)) {
    const m = await probe(src);
    return { file: src, width: m.width, height: m.height };
  }
  const st = fs.statSync(src);
  const key = hashObject({ src, size: st.size, mtime: st.mtimeMs, at, crop: crop || null, v: 2 });
  const file = path.join(cache.root, 'lift', `${key}.png`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let vf: string[] = [];
    if (crop) {
      const normalized = crop.w <= 1 && crop.h <= 1 && crop.x <= 1 && crop.y <= 1;
      const srcMeta = normalized ? await probe(src) : null;
      const cw = Math.max(2, Math.round(normalized ? crop.w * srcMeta!.width : crop.w));
      const ch = Math.max(2, Math.round(normalized ? crop.h * srcMeta!.height : crop.h));
      const cx = Math.max(0, Math.round(normalized ? crop.x * srcMeta!.width : crop.x));
      const cy = Math.max(0, Math.round(normalized ? crop.y * srcMeta!.height : crop.y));
      vf = ['-vf', `crop=${cw}:${ch}:${cx}:${cy}`];
    }
    await execFileAsync(await resolveFfmpeg(), ['-y', '-hide_banner', '-loglevel', 'error', '-ss', at.toFixed(3), '-i', src, '-frames:v', '1', ...vf, file]);
  }
  const m = await probe(file);
  return { file, width: m.width, height: m.height };
}

async function contactSheet(video: string, duration: number, out: string): Promise<void> {
  const every = Math.max(0.5, duration / 40);
  await execFileAsync(await resolveFfmpeg(), [
    '-y', '-hide_banner', '-loglevel', 'error', '-i', video,
    '-vf', `fps=1/${every.toFixed(3)},scale=320:-2,tile=8x5:padding=4:color=white`, '-frames:v', '1', out,
  ]);
}

async function probe(file: string): Promise<MediaFacts> {
  if (!fs.existsSync(file)) throw new Error(`Media not found: ${file}`);
  const { stdout } = await execFileAsync(await resolveFfprobe(), [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file,
  ]);
  const j = JSON.parse(stdout);
  return { width: j.streams?.[0]?.width ?? 0, height: j.streams?.[0]?.height ?? 0, duration: Number(j.format?.duration) || 0 };
}

async function launch(): Promise<Browser> {
  try {
    return await chromium.launch({ channel: 'chromium', headless: true });
  } catch {
    try {
      return await chromium.launch({ headless: true });
    } catch {
      return chromium.launch({ channel: 'chrome', headless: true });
    }
  }
}

function fileUrl(p: string): string {
  return `${ORIGIN}/file/${encodeURIComponent(p)}`;
}

function contentType(file: string): string {
  const ext = path.extname(file).toLowerCase();
  return ({ '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' } as Record<string, string>)[ext] || 'application/octet-stream';
}

function readJson(file: string): unknown {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'keynote';
}

function loadDotEnv(fromDir: string): void {
  let dir = fromDir;
  for (let i = 0; i < 8; i++) {
    const file = path.join(dir, '.env');
    if (fs.existsSync(file)) {
      for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
        if (m && process.env[m[1]] == null) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
      }
      return;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}
