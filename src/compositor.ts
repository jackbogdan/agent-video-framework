import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Timeline } from './timeline.js';
import { rawToComposed } from './timeline.js';
import type { NarrationManifest, NarrationClip } from './tts.js';
import { resolveFfmpeg, resolveFfprobe } from './ffmpeg-path.js';

import type { SubtitlePreset, SubtitleThemeConfig } from './schema.js';

const execFileAsync = promisify(execFile);

export interface ResolvedSubtitleTheme {
  preset: SubtitlePreset;
  style: 'box' | 'outline';
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  textColor: string;
  highlightColor: string;
  backgroundColor: string;
  backgroundOpacity: number;
  padding: number;
  borderRadius: number;
  marginBottom: number;
  marginHorizontal: number;
}

export const SUBTITLE_PRESETS: Record<SubtitlePreset, Omit<ResolvedSubtitleTheme, 'preset'>> = {
  dark: {
    style: 'box',
    fontFamily: 'SF Pro Text',
    fontSize: 40,
    bold: false,
    textColor: '#FFFFFF',
    highlightColor: '#C4B5FD',
    backgroundColor: '#000000',
    backgroundOpacity: 0.78,
    padding: 12,
    borderRadius: 12,
    marginBottom: 48,
    marginHorizontal: 80,
  },
  light: {
    style: 'box',
    fontFamily: 'SF Pro Text',
    fontSize: 40,
    bold: false,
    textColor: '#111114',
    highlightColor: '#6D28D9',
    backgroundColor: '#FFFFFF',
    backgroundOpacity: 0.9,
    padding: 12,
    borderRadius: 12,
    marginBottom: 48,
    marginHorizontal: 80,
  },
  brand: {
    style: 'box',
    fontFamily: 'SF Pro Text',
    fontSize: 40,
    bold: false,
    textColor: '#FFFFFF',
    highlightColor: '#8B5CF6',
    backgroundColor: '#0B0B10',
    backgroundOpacity: 0.82,
    padding: 12,
    borderRadius: 12,
    marginBottom: 48,
    marginHorizontal: 80,
  },
  bold: {
    style: 'box',
    fontFamily: 'SF Pro Display',
    fontSize: 48,
    bold: true,
    textColor: '#FFFFFF',
    highlightColor: '#F59E0B',
    backgroundColor: '#000000',
    backgroundOpacity: 0.86,
    padding: 14,
    borderRadius: 14,
    marginBottom: 52,
    marginHorizontal: 80,
  },
  minimal: {
    style: 'outline',
    fontFamily: 'SF Pro Text',
    fontSize: 40,
    bold: false,
    textColor: '#FFFFFF',
    highlightColor: '#D4D4D8',
    backgroundColor: '#000000',
    backgroundOpacity: 0.7,
    padding: 2,
    borderRadius: 0,
    marginBottom: 48,
    marginHorizontal: 80,
  },
};

export const DEFAULT_SUBTITLE_THEME: ResolvedSubtitleTheme = {
  preset: 'dark',
  ...SUBTITLE_PRESETS.dark,
};

export function resolveSubtitleTheme(
  input?: SubtitlePreset | SubtitleThemeConfig,
): ResolvedSubtitleTheme {
  if (!input) return { ...DEFAULT_SUBTITLE_THEME };
  if (typeof input === 'string') {
    const preset: SubtitlePreset = input in SUBTITLE_PRESETS ? (input as SubtitlePreset) : 'dark';
    return { preset, ...SUBTITLE_PRESETS[preset] };
  }
  const preset: SubtitlePreset = input.preset && input.preset in SUBTITLE_PRESETS ? input.preset : 'dark';
  const base = SUBTITLE_PRESETS[preset];
  return {
    preset,
    style: input.style ?? base.style,
    fontFamily: input.fontFamily ?? base.fontFamily,
    fontSize: input.fontSize ?? base.fontSize,
    bold: input.bold ?? base.bold,
    textColor: input.textColor ?? base.textColor,
    highlightColor: input.highlightColor ?? base.highlightColor,
    backgroundColor: input.backgroundColor ?? base.backgroundColor,
    backgroundOpacity: input.backgroundOpacity ?? base.backgroundOpacity,
    padding: input.padding ?? base.padding,
    borderRadius: input.borderRadius ?? base.borderRadius,
    marginBottom: input.marginBottom ?? base.marginBottom,
    marginHorizontal: input.marginHorizontal ?? base.marginHorizontal,
  };
}

export function hexToAssColor(hex: string, opacity = 1): string {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const r = full.slice(0, 2).toUpperCase();
  const g = full.slice(2, 4).toUpperCase();
  const b = full.slice(4, 6).toUpperCase();
  const clamped = Math.max(0, Math.min(1, opacity));
  const alpha = Math.round((1 - clamped) * 255).toString(16).padStart(2, '0').toUpperCase();
  return `&H${alpha}${b}${g}${r}`;
}

export interface CaptionOverlayItem {
  file: string;
  start: number;
  end: number;
}

export interface CaptionOverlayTracks {
  subtitles?: CaptionOverlayItem[];
  karaoke?: CaptionOverlayItem[];
  marginBottom?: number;
}

export function hexToRgba(hex: string, opacity = 1): string {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  const a = Math.max(0, Math.min(1, opacity));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

let cachedHasAss: boolean | null = null;

export async function hasAssFilter(): Promise<boolean> {
  if (cachedHasAss !== null) return cachedHasAss;
  try {
    const { stdout } = await execFileAsync(await resolveFfmpeg(), ['-hide_banner', '-filters']);
    cachedHasAss = /\bass\s+V->V\b/.test(stdout);
  } catch {
    cachedHasAss = false;
  }
  return cachedHasAss;
}

export async function probeVideoSize(videoPath: string): Promise<{ width: number; height: number }> {
  try {
    const { stdout } = await execFileAsync(await resolveFfprobe(), [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height',
      '-of', 'csv=s=x:p=0',
      videoPath,
    ]);
    const [w, h] = stdout.trim().split('x').map(Number);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h };
    }
  } catch {}
  return { width: 1920, height: 1080 };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function renderCaptionOverlays(
  cues: CaptionCue[],
  mode: 'subtitles' | 'karaoke',
  outDir: string,
  videoSize: { width: number; height: number },
  themeInput?: SubtitlePreset | SubtitleThemeConfig,
): Promise<{ items: CaptionOverlayItem[]; marginBottom: number }> {
  const theme = resolveSubtitleTheme(themeInput);
  const scale = Math.max(0.5, videoSize.height / 1080);
  const fontSize = Math.round(theme.fontSize * scale);
  const padV = Math.round(theme.padding * scale);
  const padH = Math.round(theme.padding * 1.75 * scale);
  const radius = Math.round(theme.borderRadius * scale);
  const marginH = Math.round(theme.marginHorizontal * scale);
  const marginBottom = Math.round(theme.marginBottom * scale);
  const maxWidth = Math.max(320, Math.min(videoSize.width - marginH * 2, Math.round(videoSize.width * 0.72)));

  fs.mkdirSync(outDir, { recursive: true });
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });

  const bgCss = theme.style === 'box'
    ? `background: ${hexToRgba(theme.backgroundColor, theme.backgroundOpacity)}; border-radius: ${radius}px; padding: ${padV}px ${padH}px; border: none; box-shadow: 0 ${Math.round(8 * scale)}px ${Math.round(24 * scale)}px rgba(0, 0, 0, 0.22);`
    : `background: transparent; padding: ${Math.round(6 * scale)}px ${Math.round(12 * scale)}px; text-shadow: 0 2px 10px rgba(0,0,0,0.9), 0 0 3px rgba(0,0,0,0.95);`;

  const items: CaptionOverlayItem[] = [];
  const shadowPad = Math.round(20 * scale);
  try {
    const page = await browser.newPage({
      viewport: { width: videoSize.width, height: Math.max(280, Math.round(videoSize.height * 0.45)) },
      deviceScaleFactor: 1,
    });
    await page.setContent(`<!doctype html><html><head><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      html, body { background: transparent; width: 100%; height: 100%; overflow: hidden; }
      body { display: flex; align-items: center; justify-content: center; }
      #wrap { display: inline-block; padding: ${shadowPad}px; background: transparent; }
      #card {
        display: inline-block;
        max-width: ${maxWidth}px;
        text-align: center;
        text-wrap: balance;
        font-family: ${JSON.stringify(theme.fontFamily)}, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Inter, Arial, sans-serif;
        font-size: ${fontSize}px;
        font-weight: ${theme.bold ? 600 : 400};
        line-height: 1.34;
        letter-spacing: -0.005em;
        color: ${theme.textColor};
        ${bgCss}
      }
      .w { display: inline-block; padding: ${Math.round(2 * scale)}px ${Math.round(6 * scale)}px; border-radius: ${Math.round(8 * scale)}px; margin: 0 ${Math.round(1 * scale)}px; }
      .w.past { opacity: 0.62; }
      .w.future { opacity: 0.88; }
      .w.active { opacity: 1; background: ${hexToRgba(theme.highlightColor, 0.92)}; color: #FFFFFF; }
    </style></head><body><div id="wrap"><div id="card"></div></div></body></html>`);

    const wrap = page.locator('#wrap');
    let idx = 0;

    for (const cue of cues) {
      if (mode === 'karaoke' && cue.words.length > 0) {
        for (let wi = 0; wi < cue.words.length; wi++) {
          const w = cue.words[wi];
          const start = w.start;
          const end = wi + 1 < cue.words.length ? Math.max(w.end, cue.words[wi + 1].start) : cue.end;
          if (end <= start) continue;
          const html = cue.words
            .map((word, j) => `<span class="w ${j < wi ? 'past' : j === wi ? 'active' : 'future'}">${escapeHtml(word.word)}</span>`)
            .join(' ');
          await page.evaluate((h: string) => { document.getElementById('card')!.innerHTML = h; }, html);
          const file = path.join(outDir, `k_${String(idx++).padStart(4, '0')}.png`);
          await wrap.screenshot({ path: file, omitBackground: true });
          items.push({ file, start, end });
        }
      } else {
        if (cue.end <= cue.start) continue;
        await page.evaluate((t: string) => { document.getElementById('card')!.textContent = t; }, cue.text);
        const file = path.join(outDir, `s_${String(idx++).padStart(4, '0')}.png`);
        await wrap.screenshot({ path: file, omitBackground: true });
        items.push({ file, start: cue.start, end: cue.end });
      }
    }
  } finally {
    await browser.close();
  }

  return { items, marginBottom: Math.max(0, marginBottom - shadowPad) };
}

export interface CompositeOptions {
  subtitles?: boolean;
  karaoke?: boolean;
  subtitleTheme?: SubtitlePreset | SubtitleThemeConfig;
  forceSoftware?: boolean;
  bitrate?: string;
  crf?: number;
  preset?: string;
  maxrate?: string;
  bufsize?: string;
  gop?: number;
  audioBitrate?: string;
  log?: (line: string) => void;
}

export interface CompositeResult {
  outputs: string[];
  encoder: string;
  command: string[];
  durationSeconds: number;
}

let cachedEncoder: string | null = null;

export async function detectEncoder(forceSoftware = false): Promise<string> {
  if (forceSoftware) return 'libx264';
  if (cachedEncoder) return cachedEncoder;
  try {
    const { stdout } = await execFileAsync(await resolveFfmpeg(), ['-hide_banner', '-encoders']);
    cachedEncoder = stdout.includes('h264_videotoolbox') ? 'h264_videotoolbox' : 'libx264';
  } catch {
    cachedEncoder = 'libx264';
  }
  return cachedEncoder;
}

export function encoderArgs(encoder: string, opts: CompositeOptions = {}): string[] {
  const gop = String(opts.gop ?? 300);
  if (encoder === 'h264_videotoolbox') {
    return [
      '-c:v', 'h264_videotoolbox',
      '-b:v', opts.bitrate || '3500k',
      '-allow_sw', '1',
      '-profile:v', 'high',
      '-pix_fmt', 'yuv420p',
      '-colorspace', 'bt709',
      '-color_primaries', 'bt709',
      '-color_trc', 'bt709',
      '-g', gop,
      '-movflags', '+faststart',
    ];
  }
  const cap = opts.maxrate
    ? ['-maxrate', opts.maxrate, '-bufsize', opts.bufsize || opts.maxrate]
    : [];
  return [
    '-c:v', 'libx264',
    '-crf', String(opts.crf ?? 23),
    '-preset', opts.preset || 'medium',
    '-profile:v', 'high',
    '-level:v', '4.2',
    '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-g', gop,
    '-keyint_min', '60',
    '-bf', '4',
    '-refs', '4',
    '-x264-params', 'deblock=-1,-1:aq-mode=2:aq-strength=0.8:psy-rd=0.6,0.0',
    ...cap,
    '-movflags', '+faststart',
  ];
}

interface FfmpegPlan {
  args: string[];
  outputs: string[];
}

export function buildFfmpegArgs(
  rawVideo: string,
  clipsDir: string | null,
  timeline: Timeline,
  manifest: NarrationManifest | null,
  outputBase: string,
  encoder: string,
  opts: CompositeOptions = {},
  assPaths: { subtitles?: string; karaoke?: string } = {},
  overlayTracks: CaptionOverlayTracks = {},
): FfmpegPlan {
  const inputs: string[] = ['-i', rawVideo];
  let nextInputIndex = 1;
  const filters: string[] = [];

  const segLabels: string[] = [];
  timeline.segments.forEach((seg, i) => {
    const parts = [
      `trim=start=${seg.srcStart}:end=${seg.srcEnd}`,
      'setpts=PTS-STARTPTS',
    ];
    if (seg.preHold > 0.001 || seg.postHold > 0.001) {
      const tpad: string[] = [];
      if (seg.preHold > 0.001) tpad.push(`start_mode=clone:start_duration=${seg.preHold}`);
      if (seg.postHold > 0.001) tpad.push(`stop_mode=clone:stop_duration=${seg.postHold}`);
      parts.push(`tpad=${tpad.join(':')}`);
    }
    filters.push(`[0:v]${parts.join(',')}[s${i}]`);
    segLabels.push(`[s${i}]`);
  });

  const subOverlays = opts.subtitles ? overlayTracks.subtitles : undefined;
  const karOverlays = opts.karaoke ? overlayTracks.karaoke : undefined;
  const wantSubtitles = Boolean(opts.subtitles && ((subOverlays && subOverlays.length > 0) || assPaths.subtitles));
  const wantKaraoke = Boolean(opts.karaoke && ((karOverlays && karOverlays.length > 0) || assPaths.karaoke));
  const variantCount = 1 + (wantSubtitles ? 1 : 0) + (wantKaraoke ? 1 : 0);
  const concatOut = variantCount > 1 ? '[vcat]' : '[vbase]';
  filters.push(`${segLabels.join('')}concat=n=${segLabels.length}:v=1:a=0${concatOut}`);

  const applyOverlayChain = (
    startLabel: string,
    endLabel: string,
    prefix: string,
    items: CaptionOverlayItem[],
    marginBottom: number,
  ) => {
    let cur = startLabel;
    items.forEach((item, idx) => {
      const inputIdx = nextInputIndex++;
      inputs.push('-i', item.file);
      const next = idx === items.length - 1 ? endLabel : `[${prefix}${idx}]`;
      filters.push(
        `${cur}[${inputIdx}:v]overlay=x=(W-w)/2:y=H-h-${marginBottom}:repeatlast=1:` +
        `enable='between(t,${item.start.toFixed(3)},${item.end.toFixed(3)})'${next}`,
      );
      cur = next;
    });
  };

  const marginBottom = overlayTracks.marginBottom ?? resolveSubtitleTheme(opts.subtitleTheme).marginBottom;
  const videoOutLabels: { label: string; suffix: string }[] = [];
  if (variantCount > 1) {
    const splitLabels = ['[vb]'];
    if (wantSubtitles) splitLabels.push('[vs]');
    if (wantKaraoke) splitLabels.push('[vk]');
    filters.push(`[vcat]split=${variantCount}${splitLabels.join('')}`);
    videoOutLabels.push({ label: '[vb]', suffix: '' });
    if (wantSubtitles) {
      if (subOverlays && subOverlays.length > 0) {
        applyOverlayChain('[vs]', '[vsub]', 'vsub_o', subOverlays, marginBottom);
      } else {
        filters.push(`[vs]ass=${escapeFilterPath(assPaths.subtitles!)}[vsub]`);
      }
      videoOutLabels.push({ label: '[vsub]', suffix: '-subtitles' });
    }
    if (wantKaraoke) {
      if (karOverlays && karOverlays.length > 0) {
        applyOverlayChain('[vk]', '[vkar]', 'vkar_o', karOverlays, marginBottom);
      } else {
        filters.push(`[vk]ass=${escapeFilterPath(assPaths.karaoke!)}[vkar]`);
      }
      videoOutLabels.push({ label: '[vkar]', suffix: '-karaoke' });
    }
  } else {
    videoOutLabels.push({ label: '[vbase]', suffix: '' });
  }

  let audioLabel: string | null = null;
  if (manifest && clipsDir && timeline.audio.length > 0) {
    const clipLabels: string[] = [];
    timeline.audio.forEach((a, idx) => {
      const inputIndex = nextInputIndex++;
      inputs.push('-i', path.join(clipsDir, a.file));
      const delayMs = Math.max(0, Math.round(a.at * 1000));
      filters.push(
        `[${inputIndex}:a]adelay=${delayMs}|${delayMs},` +
        `aformat=sample_rates=48000:channel_layouts=stereo[a${idx}]`,
      );
      clipLabels.push(`[a${idx}]`);
    });
    const silenceIndex = nextInputIndex++;
    inputs.push('-f', 'lavfi', '-t', timeline.totalDuration.toFixed(2), '-i', 'anullsrc=r=48000:cl=stereo');
    filters.push(`[${silenceIndex}:a]aformat=sample_rates=48000:channel_layouts=stereo[sil]`);
    filters.push(
      `${clipLabels.join('')}[sil]amix=inputs=${timeline.audio.length + 1}:duration=longest:normalize=0[aout]`,
    );
    audioLabel = '[aout]';
  }

  const audioOutLabels: (string | null)[] = videoOutLabels.map(() => null);
  if (audioLabel) {
    if (videoOutLabels.length > 1) {
      const splitLabels = videoOutLabels.map((_, i) => `[ao${i}]`);
      filters.push(`${audioLabel}asplit=${videoOutLabels.length}${splitLabels.join('')}`);
      splitLabels.forEach((l, i) => { audioOutLabels[i] = l; });
    } else {
      audioOutLabels[0] = audioLabel;
    }
  }

  const outputs: string[] = [];
  const outputArgs: string[] = [];
  const vArgs = encoderArgs(encoder, opts);
  for (const [vi, v] of videoOutLabels.entries()) {
    const out = `${outputBase}${v.suffix}.mp4`;
    outputs.push(out);
    outputArgs.push('-map', v.label);
    const aLabel = audioOutLabels[vi];
    if (aLabel) {
      outputArgs.push('-map', aLabel, '-c:a', 'aac', '-b:a', opts.audioBitrate || '128k', '-ar', '48000', '-ac', '2');
    }
    outputArgs.push(...vArgs, '-t', timeline.totalDuration.toFixed(2), out);
  }

  const args = [
    '-y', '-hide_banner',
    ...inputs,
    '-filter_complex', filters.join(';'),
    ...outputArgs,
  ];
  return { args, outputs };
}

function escapeFilterPath(p: string): string {
  return `'${p.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:')}'`;
}

export async function composite(
  rawVideo: string,
  clipsDir: string | null,
  timeline: Timeline,
  manifest: NarrationManifest | null,
  outputBase: string,
  opts: CompositeOptions = {},
): Promise<CompositeResult> {
  const log = opts.log || (() => {});
  // Content-adaptive libx264 CRF produces 5-15x smaller files than CBR VideoToolbox
  // at equal or sharper UI text clarity.
  const encoder: string = 'libx264';
  const encodeOpts: CompositeOptions = opts.maxrate || opts.bitrate
    ? opts
    : { ...opts, maxrate: '4500k', bufsize: '9000k' };
  const started = Date.now();

  const assPaths: { subtitles?: string; karaoke?: string } = {};
  const overlayTracks: CaptionOverlayTracks = {};
  const overlayTmpDir = `${outputBase}.caption-cards`;

  if (manifest && (opts.subtitles || opts.karaoke)) {
    const cues = buildCues(timeline, manifest);
    if (opts.subtitles) {
      assPaths.subtitles = `${outputBase}.subtitles.ass`;
      fs.writeFileSync(assPaths.subtitles, buildAss(cues, 'subtitles', opts.subtitleTheme));
    }
    if (opts.karaoke) {
      assPaths.karaoke = `${outputBase}.karaoke.ass`;
      fs.writeFileSync(assPaths.karaoke, buildAss(cues, 'karaoke', opts.subtitleTheme));
    }
    if (cues.length > 0) {
      try {
        const videoSize = await probeVideoSize(rawVideo);
        if (opts.subtitles) {
          const rendered = await renderCaptionOverlays(cues, 'subtitles', path.join(overlayTmpDir, 'sub'), videoSize, opts.subtitleTheme);
          overlayTracks.subtitles = rendered.items;
          overlayTracks.marginBottom = rendered.marginBottom;
        }
        if (opts.karaoke) {
          const rendered = await renderCaptionOverlays(cues, 'karaoke', path.join(overlayTmpDir, 'kar'), videoSize, opts.subtitleTheme);
          overlayTracks.karaoke = rendered.items;
          overlayTracks.marginBottom = rendered.marginBottom;
        }
      } catch (err) {
        const assOk = await hasAssFilter();
        if (!assOk) {
          throw new Error(
            `Caption overlay rendering failed (${err instanceof Error ? err.message : String(err)}) ` +
            'and this ffmpeg build does not include the libass "ass" filter.',
          );
        }
        log(`  Caption PNG overlay unavailable (${err instanceof Error ? err.message : String(err)}); falling back to libass`);
      }
    }
  }

  const plan = buildFfmpegArgs(rawVideo, clipsDir, timeline, manifest, outputBase, encoder, encodeOpts, assPaths, overlayTracks);
  log(`  Encoder: ${encoder}; outputs: ${plan.outputs.map(o => path.basename(o)).join(', ')}`);

  const ffmpeg = await resolveFfmpeg();
  try {
    try {
      await execFileAsync(ffmpeg, plan.args, { maxBuffer: 32 * 1024 * 1024 });
    } catch (err) {
      if (encoder === 'h264_videotoolbox') {
        log('  VideoToolbox encode failed; retrying with libx264');
        const swPlan = buildFfmpegArgs(rawVideo, clipsDir, timeline, manifest, outputBase, 'libx264', opts, assPaths, overlayTracks);
        await execFileAsync(ffmpeg, swPlan.args, { maxBuffer: 32 * 1024 * 1024 });
        return {
          outputs: swPlan.outputs,
          encoder: 'libx264',
          command: swPlan.args,
          durationSeconds: (Date.now() - started) / 1000,
        };
      }
      throw err;
    }
  } finally {
    fs.rmSync(overlayTmpDir, { recursive: true, force: true });
  }

  if (manifest) {
    const cues = buildCues(timeline, manifest);
    if (cues.length > 0) {
      fs.writeFileSync(`${outputBase}.vtt`, buildVtt(cues));
      fs.writeFileSync(`${outputBase}.srt`, buildSrt(cues));
    }
  }

  return {
    outputs: plan.outputs,
    encoder,
    command: plan.args,
    durationSeconds: (Date.now() - started) / 1000,
  };
}

export interface WordTiming {
  word: string;
  start: number;
  end: number;
}

export interface CaptionCue {
  start: number;
  end: number;
  text: string;
  words: WordTiming[];
}

export function alignmentToWords(clip: NarrationClip): WordTiming[] {
  const al = clip.alignment;
  if (!al || al.characters.length === 0) return [];
  const words: WordTiming[] = [];
  let current = '';
  let start = 0;
  for (let i = 0; i < al.characters.length; i++) {
    const ch = al.characters[i];
    if (/\s/.test(ch)) {
      if (current) {
        words.push({ word: current, start, end: al.endTimes[i - 1] ?? start });
        current = '';
      }
    } else {
      if (!current) start = al.startTimes[i] ?? 0;
      current += ch;
    }
  }
  if (current) {
    words.push({ word: current, start, end: al.endTimes[al.endTimes.length - 1] ?? start });
  }
  return words;
}

const MAX_WORDS_PER_CUE = 15;
const MAX_CHARS_PER_CUE = 88;
const MIN_TRAILING_WORDS = 4;
const CLAUSE_BREAK_WORDS = new Set(['and', 'or', 'but', 'so', 'while', 'when', 'where', 'with', 'that', 'which', 'because']);

function chunkWordGroup<T>(items: T[], textOf: (item: T) => string, maxWords = MAX_WORDS_PER_CUE, maxChars = MAX_CHARS_PER_CUE): T[][] {
  if (items.length === 0) return [];
  const fullText = items.map(textOf).join(' ');
  if (items.length <= maxWords && fullText.length <= maxChars) return [items];

  const count = Math.max(2, Math.ceil(Math.max(items.length / maxWords, fullText.length / maxChars)));
  const out: T[][] = [];
  let start = 0;

  for (let part = 0; part < count; part++) {
    const remainingParts = count - part;
    const remainingItems = items.length - start;
    if (remainingParts === 1 || remainingItems <= maxWords) {
      out.push(items.slice(start));
      break;
    }
    const target = Math.round(remainingItems / remainingParts);
    const minCut = Math.max(MIN_TRAILING_WORDS, target - 4);
    const maxCut = Math.min(remainingItems - MIN_TRAILING_WORDS, maxWords, target + 4);
    let bestCut = Math.max(minCut, Math.min(maxCut, target));
    let bestScore = -Infinity;

    for (let cut = minCut; cut <= maxCut; cut++) {
      const candidateText = items.slice(start, start + cut).map(textOf).join(' ');
      if (candidateText.length > maxChars && cut > minCut) continue;
      const prevWord = textOf(items[start + cut - 1]);
      const nextWord = textOf(items[start + cut]).toLowerCase().replace(/[^a-z]/g, '');
      let score = -Math.abs(cut - target) * 2;
      if (/[,;:—–-]$/.test(prevWord)) score += 12;
      if (CLAUSE_BREAK_WORDS.has(nextWord)) score += 6;
      if (score > bestScore) {
        bestScore = score;
        bestCut = cut;
      }
    }
    out.push(items.slice(start, start + bestCut));
    start += bestCut;
  }

  return out;
}

export function splitCaptionChunks<T>(
  items: T[],
  textOf: (item: T) => string,
  maxWords = MAX_WORDS_PER_CUE,
  maxChars = MAX_CHARS_PER_CUE,
): T[][] {
  if (items.length === 0) return [];
  const sentences: T[][] = [];
  let current: T[] = [];
  for (const item of items) {
    current.push(item);
    if (/[.!?]["')]*$/.test(textOf(item))) {
      sentences.push(current);
      current = [];
    }
  }
  if (current.length) sentences.push(current);

  const chunks: T[][] = [];
  for (const sentence of sentences) {
    for (const part of chunkWordGroup(sentence, textOf, maxWords, maxChars)) {
      chunks.push(part);
    }
  }
  // Merge a tiny orphan tail (1-2 words) into the previous chunk if it still fits reasonably on 2 lines
  if (chunks.length >= 2) {
    const last = chunks[chunks.length - 1];
    const prev = chunks[chunks.length - 2];
    if (last.length < MIN_TRAILING_WORDS && prev.length + last.length <= maxWords + 3) {
      chunks[chunks.length - 2] = [...prev, ...last];
      chunks.pop();
    }
  }
  return chunks;
}

export function splitCaptionPhrases(text: string, maxWords = MAX_WORDS_PER_CUE, maxChars = MAX_CHARS_PER_CUE): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return splitCaptionChunks(words, w => w, maxWords, maxChars).map(group => group.join(' '));
}

export function buildCues(timeline: Timeline, manifest: NarrationManifest): CaptionCue[] {
  const cues: CaptionCue[] = [];
  const placementByIndex = new Map(timeline.audio.map(a => [a.clipIndex, a]));

  for (const clip of manifest.clips) {
    if (!clip.text || clip.duration <= 0) continue;
    const placement = placementByIndex.get(clip.index);
    if (!placement) continue;
    const base = placement.at;

    const words = alignmentToWords(clip);
    if (words.length === 0) {
      const phrases = splitCaptionPhrases(clip.text);
      const totalWords = phrases.reduce((s, p) => s + p.split(/\s+/).length, 0) || 1;
      let cursor = base;
      for (const phrase of phrases) {
        const share = (phrase.split(/\s+/).length / totalWords) * clip.duration;
        cues.push({ start: round3(cursor), end: round3(cursor + share), text: phrase, words: [] });
        cursor += share;
      }
      continue;
    }
    for (const chunk of splitCaptionChunks(words, w => w.word)) {
      cues.push({
        start: round3(base + chunk[0].start),
        end: round3(base + chunk[chunk.length - 1].end),
        text: chunk.map(w => w.word).join(' '),
        words: chunk.map(w => ({ word: w.word, start: round3(base + w.start), end: round3(base + w.end) })),
      });
    }
  }
  return cues.sort((a, b) => a.start - b.start);
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function fmtVtt(t: number): string {
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = (t % 60).toFixed(3).padStart(6, '0');
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s}`;
}

export function buildVtt(cues: CaptionCue[]): string {
  const lines = ['WEBVTT', ''];
  cues.forEach((c, i) => {
    lines.push(String(i + 1), `${fmtVtt(c.start)} --> ${fmtVtt(c.end)}`, c.text, '');
  });
  return lines.join('\n');
}

export function buildSrt(cues: CaptionCue[]): string {
  const fmt = (t: number) => fmtVtt(t).replace('.', ',');
  const lines: string[] = [];
  cues.forEach((c, i) => {
    lines.push(String(i + 1), `${fmt(c.start)} --> ${fmt(c.end)}`, c.text, '');
  });
  return lines.join('\n');
}

export function buildAssHeader(themeInput?: SubtitlePreset | SubtitleThemeConfig): string {
  const theme = resolveSubtitleTheme(themeInput);
  const primary = hexToAssColor(theme.textColor, 1);
  const secondary = hexToAssColor(theme.highlightColor, 0.85);
  const bg = hexToAssColor(theme.backgroundColor, theme.backgroundOpacity);
  const boldFlag = theme.bold ? -1 : 0;
  const borderStyle = theme.style === 'box' ? 3 : 1;
  const outline = theme.padding;
  const shadow = theme.style === 'box' ? 0 : 1;

  return `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Demo,${theme.fontFamily},${theme.fontSize},${primary},${secondary},${bg},${bg},${boldFlag},0,0,0,100,100,0,0,${borderStyle},${outline},${shadow},2,${theme.marginHorizontal},${theme.marginHorizontal},${theme.marginBottom},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
}

function fmtAss(t: number): string {
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const cs = Math.round((t - Math.floor(t)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function buildAss(
  cues: CaptionCue[],
  mode: 'subtitles' | 'karaoke',
  theme?: SubtitlePreset | SubtitleThemeConfig,
): string {
  const events = cues.map(c => {
    let text: string;
    if (mode === 'karaoke' && c.words.length > 0) {
      text = c.words
        .map(w => `{\\k${Math.max(1, Math.round((w.end - w.start) * 100))}}${escapeAss(w.word)} `)
        .join('')
        .trimEnd();
    } else {
      text = escapeAss(c.text);
    }
    return `Dialogue: 0,${fmtAss(c.start)},${fmtAss(c.end)},Demo,,0,0,0,,${text}`;
  });
  return buildAssHeader(theme) + events.join('\n') + '\n';
}

function escapeAss(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\n/g, '\\N');
}

export function retimeEvents<T extends { time: number }>(timeline: Timeline, events: T[]): T[] {
  return events.map(e => ({ ...e, time: rawToComposed(timeline, e.time) }));
}
