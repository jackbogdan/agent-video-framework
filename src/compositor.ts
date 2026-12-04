import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Timeline } from './timeline.js';
import { rawToComposed } from './timeline.js';
import type { NarrationManifest, NarrationClip } from './tts.js';
import { resolveFfmpeg } from './ffmpeg-path.js';

const execFileAsync = promisify(execFile);

export interface CompositeOptions {
  subtitles?: boolean;
  karaoke?: boolean;
  forceSoftware?: boolean;
  bitrate?: string;
  crf?: number;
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
  if (encoder === 'h264_videotoolbox') {
    return [
      '-c:v', 'h264_videotoolbox',
      '-b:v', opts.bitrate || '6000k',
      '-allow_sw', '1',
      '-profile:v', 'high',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
    ];
  }
  return [
    '-c:v', 'libx264',
    '-crf', String(opts.crf ?? 22),
    '-preset', 'veryfast',
    '-profile:v', 'high',
    '-pix_fmt', 'yuv420p',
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
): FfmpegPlan {
  const inputs: string[] = ['-i', rawVideo];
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

  const wantSubtitles = Boolean(opts.subtitles && assPaths.subtitles);
  const wantKaraoke = Boolean(opts.karaoke && assPaths.karaoke);
  const variantCount = 1 + (wantSubtitles ? 1 : 0) + (wantKaraoke ? 1 : 0);
  const concatOut = variantCount > 1 ? '[vcat]' : '[vbase]';
  filters.push(`${segLabels.join('')}concat=n=${segLabels.length}:v=1:a=0${concatOut}`);

  const videoOutLabels: { label: string; suffix: string; ass?: string }[] = [];
  if (variantCount > 1) {
    const splitLabels = ['[vb]'];
    if (wantSubtitles) splitLabels.push('[vs]');
    if (wantKaraoke) splitLabels.push('[vk]');
    filters.push(`[vcat]split=${variantCount}${splitLabels.join('')}`);
    videoOutLabels.push({ label: '[vb]', suffix: '' });
    if (wantSubtitles) {
      filters.push(`[vs]ass=${escapeFilterPath(assPaths.subtitles!)}[vsub]`);
      videoOutLabels.push({ label: '[vsub]', suffix: '-subtitles' });
    }
    if (wantKaraoke) {
      filters.push(`[vk]ass=${escapeFilterPath(assPaths.karaoke!)}[vkar]`);
      videoOutLabels.push({ label: '[vkar]', suffix: '-karaoke' });
    }
  } else {
    videoOutLabels.push({ label: '[vbase]', suffix: '' });
  }

  let audioLabel: string | null = null;
  if (manifest && clipsDir && timeline.audio.length > 0) {
    const clipLabels: string[] = [];
    timeline.audio.forEach((a, idx) => {
      inputs.push('-i', path.join(clipsDir, a.file));
      const inputIndex = 1 + idx;
      const delayMs = Math.max(0, Math.round(a.at * 1000));
      filters.push(
        `[${inputIndex}:a]adelay=${delayMs}|${delayMs},` +
        `aformat=sample_rates=48000:channel_layouts=stereo[a${idx}]`,
      );
      clipLabels.push(`[a${idx}]`);
    });
    const silenceIndex = 1 + timeline.audio.length;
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
      outputArgs.push('-map', aLabel, '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2');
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
  const encoder = await detectEncoder(opts.forceSoftware);
  const started = Date.now();

  const assPaths: { subtitles?: string; karaoke?: string } = {};
  if (manifest && (opts.subtitles || opts.karaoke)) {
    const cues = buildCues(timeline, manifest);
    if (opts.subtitles) {
      assPaths.subtitles = `${outputBase}.subtitles.ass`;
      fs.writeFileSync(assPaths.subtitles, buildAss(cues, 'subtitles'));
    }
    if (opts.karaoke) {
      assPaths.karaoke = `${outputBase}.karaoke.ass`;
      fs.writeFileSync(assPaths.karaoke, buildAss(cues, 'karaoke'));
    }
  }

  const plan = buildFfmpegArgs(rawVideo, clipsDir, timeline, manifest, outputBase, encoder, opts, assPaths);
  log(`  Encoder: ${encoder}; outputs: ${plan.outputs.map(o => path.basename(o)).join(', ')}`);

  const ffmpeg = await resolveFfmpeg();
  try {
    await execFileAsync(ffmpeg, plan.args, { maxBuffer: 32 * 1024 * 1024 });
  } catch (err) {
    if (encoder === 'h264_videotoolbox') {
      log('  VideoToolbox encode failed; retrying with libx264');
      const swPlan = buildFfmpegArgs(rawVideo, clipsDir, timeline, manifest, outputBase, 'libx264', opts, assPaths);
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

const MAX_WORDS_PER_CUE = 8;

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
      cues.push({ start: base, end: base + clip.duration, text: clip.text, words: [] });
      continue;
    }
    for (let i = 0; i < words.length; i += MAX_WORDS_PER_CUE) {
      const chunk = words.slice(i, i + MAX_WORDS_PER_CUE);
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

const ASS_HEADER = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Demo,Helvetica,52,&H00FFFFFF,&H0000D7FF,&H96000000,&H96000000,-1,0,0,0,100,100,0,0,1,2,1,2,80,80,56,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

function fmtAss(t: number): string {
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const cs = Math.round((t - Math.floor(t)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function buildAss(cues: CaptionCue[], mode: 'subtitles' | 'karaoke'): string {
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
  return ASS_HEADER + events.join('\n') + '\n';
}

function escapeAss(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\n/g, '\\N');
}

export function retimeEvents<T extends { time: number }>(timeline: Timeline, events: T[]): T[] {
  return events.map(e => ({ ...e, time: rawToComposed(timeline, e.time) }));
}
