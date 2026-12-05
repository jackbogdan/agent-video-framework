import { spawn } from 'node:child_process';
import { resolveFfmpeg } from './ffmpeg-path.js';
import type { CharacterAlignment, TtsFetcher, TtsRequest, TtsResult } from './tts.js';

export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const DEFAULT_KOKORO_VOICE = 'af_heart';
export const DEFAULT_KOKORO_DTYPE: KokoroDtype = 'fp32';

export const KOKORO_CURATED_VOICES = [
  'af_heart',
  'af_bella',
  'bf_emma',
  'af_nicole',
  'af_sarah',
  'af_aoede',
  'af_kore',
  'am_fenrir',
  'am_puck',
  'am_michael',
  'bm_george',
  'bm_fable',
] as const;

export type KokoroDtype = 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16';

export function resolveKokoroDtype(explicit?: string): KokoroDtype {
  const raw = (explicit || process.env.AVF_KOKORO_DTYPE || DEFAULT_KOKORO_DTYPE).trim().toLowerCase();
  if (raw === 'fp32' || raw === 'fp16' || raw === 'q8' || raw === 'q4' || raw === 'q4f16') return raw;
  throw new Error(`Unsupported Kokoro dtype "${raw}". Expected fp32, fp16, q8, q4, or q4f16.`);
}

export const KOKORO_VOICE_NOTES: Record<string, { accent: string; grade: string; style: string }> = {
  af_heart: { accent: 'US (F)', grade: 'A ', style: 'Warm, expressive keynote narrator (default — highest fidelity)' },
  af_bella: { accent: 'US (F)', grade: 'A-', style: 'Clear, natural product storyteller' },
  bf_emma: { accent: 'UK (F)', grade: 'B-', style: 'Polished British editorial' },
  af_nicole: { accent: 'US (F)', grade: 'B-', style: 'Soft, close-mic studio read' },
  af_sarah: { accent: 'US (F)', grade: 'C+', style: 'Calm, poised explainer' },
  af_aoede: { accent: 'US (F)', grade: 'C+', style: 'Clear, balanced presenter' },
  af_kore: { accent: 'US (F)', grade: 'C+', style: 'Crisp, direct narration' },
  am_fenrir: { accent: 'US (M)', grade: 'C+', style: 'Deep, confident launch film' },
  am_puck: { accent: 'US (M)', grade: 'C+', style: 'Energetic, modern demo narrator' },
  am_michael: { accent: 'US (M)', grade: 'C+', style: 'Grounded, measured keynote narrator' },
  bm_george: { accent: 'UK (M)', grade: 'C ', style: 'Classic British keynote' },
  bm_fable: { accent: 'UK (M)', grade: 'C ', style: 'Warm British storyteller' },
};

export interface KokoroOptions {
  modelId?: string;
  dtype?: KokoroDtype;
  device?: 'cpu' | 'wasm';
  log?: (line: string) => void;
}

export interface KokoroSetupResult {
  modelId: string;
  dtype: KokoroDtype;
  voices: string[];
  loadMs: number;
}

interface KokoroInstance {
  voices: Record<string, unknown>;
  generate: (text: string, opts?: { voice?: string; speed?: number }) => Promise<{
    audio: Float32Array;
    sampling_rate: number;
  }>;
}

const instanceCache = new Map<string, Promise<KokoroInstance>>();
let generateQueue: Promise<unknown> = Promise.resolve();

function serializeGenerate<T>(fn: () => Promise<T>): Promise<T> {
  const next = generateQueue.then(fn, fn);
  generateQueue = next.then(() => undefined, () => undefined);
  return next;
}

/**
 * Split narration text into clean sentence/clause chunks safely under Kokoro-82M's
 * 510-phoneme limit per forward pass while preserving exact character offsets.
 */
export function splitIntoSpeechChunks(text: string, maxChars = 260): string[] {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences: string[] = [];
  let buf = '';
  for (const part of clean.split(/(?<=[.!?])\s+/)) {
    if (!part) continue;
    if (part.length > maxChars) {
      if (buf) { sentences.push(buf); buf = ''; }
      // Split an unusually long sentence on clause punctuation, falling back to word boundaries
      let sub = '';
      for (const piece of part.split(/(?<=[,;:—–])\s+/)) {
        if (sub && sub.length + 1 + piece.length > maxChars) {
          sentences.push(sub);
          sub = piece;
        } else {
          sub = sub ? `${sub} ${piece}` : piece;
        }
        while (sub.length > maxChars) {
          let cut = sub.lastIndexOf(' ', maxChars);
          if (cut < Math.floor(maxChars * 0.4)) cut = maxChars;
          sentences.push(sub.slice(0, cut).trim());
          sub = sub.slice(cut).trim();
        }
      }
      if (sub) sentences.push(sub);
      continue;
    }
    if (buf && buf.length + 1 + part.length > maxChars) {
      sentences.push(buf);
      buf = part;
    } else {
      buf = buf ? `${buf} ${part}` : part;
    }
  }
  if (buf) sentences.push(buf);
  return sentences;
}

function charSpeakWeight(ch: string): number {
  if (/[.!?]/.test(ch)) return 4.2;
  if (/[,;:—–]/.test(ch)) return 2.4;
  if (/\s/.test(ch)) return 0.7;
  if (/[0-9]/.test(ch)) return 1.8;
  return 1.0;
}

/**
 * Build a monotonic CharacterAlignment over `fullText` anchored to the real measured
 * audio duration of each synthesized chunk (with natural pause gaps between chunks).
 */
export function buildWeightedAlignment(
  chunks: Array<{ text: string; startSec: number; durationSec: number }>,
  fullText: string,
): CharacterAlignment {
  const characters: string[] = [];
  const startTimes: number[] = [];
  const endTimes: number[] = [];

  if (!fullText || chunks.length === 0) {
    return { characters, startTimes, endTimes };
  }

  let cursor = 0;
  let lastEnd = 0;

  for (let ci = 0; ci < chunks.length; ci++) {
    const chunk = chunks[ci];
    const idx = fullText.indexOf(chunk.text, cursor);
    const chunkStartIdx = idx >= 0 ? idx : cursor;

    // Emit any whitespace separator between the previous chunk and this one
    for (let k = cursor; k < chunkStartIdx; k++) {
      characters.push(fullText[k]);
      startTimes.push(round3(lastEnd));
      endTimes.push(round3(Math.max(lastEnd, chunk.startSec)));
    }

    const chars = [...chunk.text];
    const weights = chars.map(charSpeakWeight);
    const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    for (let j = 0; j < chars.length; j++) {
      const s = chunk.startSec + (acc / totalWeight) * chunk.durationSec;
      acc += weights[j];
      const e = chunk.startSec + (acc / totalWeight) * chunk.durationSec;
      characters.push(chars[j]);
      startTimes.push(round3(s));
      endTimes.push(round3(e));
    }

    lastEnd = chunk.startSec + chunk.durationSec;
    cursor = chunkStartIdx + chunk.text.length;
  }

  // Emit any trailing characters cleanly
  for (let k = cursor; k < fullText.length; k++) {
    characters.push(fullText[k]);
    startTimes.push(round3(lastEnd));
    endTimes.push(round3(lastEnd));
  }

  return { characters, startTimes, endTimes };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function concatFloat32(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function encodePcmToMp3(samples: Float32Array, sampleRate: number): Promise<Buffer> {
  const ffmpeg = await resolveFfmpeg();
  return new Promise<Buffer>((resolve, reject) => {
    const proc = spawn(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'f32le', '-ar', String(sampleRate), '-ac', '1', '-i', 'pipe:0',
      '-ar', '44100', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k',
      '-f', 'mp3', 'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'pipe'] });

    const chunks: Buffer[] = [];
    let err = '';
    proc.stdout.on('data', (d: Buffer) => chunks.push(d));
    proc.stderr.on('data', (d: Buffer) => { err += d.toString(); });
    proc.on('error', reject);
    proc.on('close', code => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`ffmpeg Kokoro MP3 encode failed (code ${code}): ${err.slice(-400)}`));
    });

    const pcmBuf = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
    proc.stdin.end(pcmBuf);
  });
}

async function loadKokoro(opts: KokoroOptions = {}): Promise<KokoroInstance> {
  const modelId = opts.modelId || KOKORO_MODEL_ID;
  const dtype = resolveKokoroDtype(opts.dtype);
  const device = opts.device || 'cpu';
  const cacheKey = `${modelId}|${dtype}|${device}`;
  let pending = instanceCache.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      let mod: { KokoroTTS?: { from_pretrained: (id: string, o?: Record<string, unknown>) => Promise<KokoroInstance> } };
      try {
        mod = (await import('kokoro-js')) as unknown as typeof mod;
      } catch {
        throw new Error(
          'kokoro-js is not installed. Run `npm install kokoro-js` (or `npm run setup:kokoro`) to enable local Kokoro-82M TTS.',
        );
      }
      if (!mod.KokoroTTS) {
        throw new Error('kokoro-js module did not export KokoroTTS');
      }
      const sizeHint = dtype === 'fp32' ? '~326MB' : dtype === 'fp16' ? '~163MB' : '~92MB';
      opts.log?.(`  Loading Kokoro-82M (${dtype}) — first run downloads & caches model weights (${sizeHint})...`);
      return mod.KokoroTTS.from_pretrained(modelId, { dtype, device });
    })();
    instanceCache.set(cacheKey, pending);
    pending.catch(() => instanceCache.delete(cacheKey));
  }
  return pending;
}

export async function isKokoroAvailable(): Promise<boolean> {
  try {
    await import('kokoro-js');
    return true;
  } catch {
    return false;
  }
}

export async function setupKokoro(opts: KokoroOptions = {}): Promise<KokoroSetupResult> {
  const modelId = opts.modelId || KOKORO_MODEL_ID;
  const dtype = (opts.dtype || (process.env.AVF_KOKORO_DTYPE as KokoroDtype | undefined) || DEFAULT_KOKORO_DTYPE) as KokoroDtype;
  const t0 = Date.now();
  const tts = await loadKokoro({ ...opts, modelId, dtype });
  return {
    modelId,
    dtype,
    voices: Object.keys(tts.voices || {}),
    loadMs: Date.now() - t0,
  };
}

export function createKokoroFetcher(opts: KokoroOptions = {}): TtsFetcher {
  return async (req: TtsRequest): Promise<TtsResult> => {
    const modelId = req.modelId && req.modelId.includes('Kokoro') ? req.modelId : (opts.modelId || KOKORO_MODEL_ID);
    const dtype = resolveKokoroDtype(req.dtype || opts.dtype);
    const tts = await loadKokoro({ ...opts, modelId, dtype });
    const availableVoices = Object.keys(tts.voices || {});
    const requestedVoice = req.voiceId || DEFAULT_KOKORO_VOICE;
    const voice = availableVoices.length === 0 || availableVoices.includes(requestedVoice)
      ? requestedVoice
      : DEFAULT_KOKORO_VOICE;
    if (requestedVoice !== voice) {
      opts.log?.(`  Kokoro voice "${requestedVoice}" not found; using default "${voice}"`);
    }
    const speed = typeof req.voiceSettings?.speed === 'number' && req.voiceSettings.speed > 0
      ? Math.max(0.5, Math.min(2.0, req.voiceSettings.speed))
      : 1.0;

    const cleanText = req.text.trim().replace(/\s+/g, ' ');
    const textChunks = splitIntoSpeechChunks(cleanText);
    const pcmParts: Float32Array[] = [];
    const timedChunks: Array<{ text: string; startSec: number; durationSec: number }> = [];
    let sampleRate = 24000;
    let cursorSec = 0;
    const pauseSec = 0.2;

    for (let i = 0; i < textChunks.length; i++) {
      const chunkText = textChunks[i];
      const generated = await serializeGenerate(() => tts.generate(chunkText, { voice, speed }));
      sampleRate = generated.sampling_rate || 24000;
      const chunkDur = generated.audio.length / sampleRate;
      timedChunks.push({ text: chunkText, startSec: cursorSec, durationSec: chunkDur });
      pcmParts.push(generated.audio);
      cursorSec += chunkDur;
      if (i < textChunks.length - 1) {
        const gapSamples = Math.round(sampleRate * pauseSec);
        pcmParts.push(new Float32Array(gapSamples));
        cursorSec += gapSamples / sampleRate;
      }
    }

    const fullPcm = concatFloat32(pcmParts);
    const mp3 = await encodePcmToMp3(fullPcm, sampleRate);
    const alignment = buildWeightedAlignment(timedChunks, cleanText);
    return {
      audio: mp3,
      duration: round3(cursorSec),
      alignment,
    };
  };
}

export const kokoroFetcher: TtsFetcher = createKokoroFetcher();
