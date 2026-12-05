import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { ContentCache, hashObject, type CacheOptions } from './cache.js';
import type { NormalizedScript } from './schema.js';
import { resolveFfprobe } from './ffmpeg-path.js';
import { createKokoroFetcher, DEFAULT_KOKORO_DTYPE, DEFAULT_KOKORO_VOICE, KOKORO_MODEL_ID, resolveKokoroDtype } from './kokoro.js';

const execFileAsync = promisify(execFile);

export type TtsProvider = 'elevenlabs' | 'kokoro';

export function resolveTtsProvider(explicit?: string): TtsProvider {
  const raw = (explicit || process.env.AVF_TTS_PROVIDER || '').trim().toLowerCase();
  if (!raw || raw === 'elevenlabs') return 'elevenlabs';
  if (raw === 'kokoro' || raw === 'kokoro-82m') return 'kokoro';
  throw new Error(`Unsupported TTS provider "${raw}". Expected "elevenlabs" or "kokoro".`);
}

export interface CharacterAlignment {
  characters: string[];
  startTimes: number[];
  endTimes: number[];
}

export interface NarrationClip {
  index: number;
  text: string;
  duration: number;
  file: string;
  timing: 'during' | 'before';
  alignment?: CharacterAlignment;
  cached?: boolean;
}

export interface NarrationManifest {
  provider?: TtsProvider;
  voiceId: string;
  modelId: string;
  segmentGap: number;
  clips: NarrationClip[];
}

export interface VoiceSettings {
  stability?: number;
  similarity_boost?: number;
  style?: number;
  use_speaker_boost?: boolean;
  speed?: number;
}

export interface TtsRequest {
  text: string;
  voiceId: string;
  modelId: string;
  outputFormat: string;
  provider?: TtsProvider;
  dtype?: string;
  previousText?: string;
  nextText?: string;
  voiceSettings?: VoiceSettings;
}

export interface TtsResult {
  audio: Buffer;
  duration: number;
  alignment?: CharacterAlignment;
}

export type TtsFetcher = (req: TtsRequest, apiKey: string) => Promise<TtsResult>;

export interface GenerateNarrationOptions {
  provider?: TtsProvider;
  apiKey?: string;
  voiceId?: string;
  modelId?: string;
  concurrency?: number;
  maxAttempts?: number;
  fetcher?: TtsFetcher;
  cache?: CacheOptions;
  log?: (line: string) => void;
}

const DEFAULT_MODEL = 'eleven_turbo_v2_5';
const DEFAULT_FORMAT = 'mp3_44100_128';

export function clipCacheKey(req: TtsRequest): string {
  const base = {
    text: req.text,
    voiceId: req.voiceId,
    modelId: req.modelId,
    outputFormat: req.outputFormat,
    ...(req.provider && req.provider !== 'elevenlabs' ? { provider: req.provider } : {}),
    ...(req.provider === 'kokoro' && req.dtype && req.dtype !== DEFAULT_KOKORO_DTYPE ? { dtype: req.dtype } : {}),
  };
  const context = req.previousText || req.nextText || req.voiceSettings
    ? { previousText: req.previousText || '', nextText: req.nextText || '', voiceSettings: req.voiceSettings || null }
    : {};
  return hashObject({ ...base, ...context });
}

export const elevenLabsFetcher: TtsFetcher = async (req, apiKey) => {
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(req.voiceId)}/with-timestamps`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: req.text,
      model_id: req.modelId,
      output_format: req.outputFormat,
      ...(req.previousText ? { previous_text: req.previousText } : {}),
      ...(req.nextText ? { next_text: req.nextText } : {}),
      ...(req.voiceSettings ? { voice_settings: req.voiceSettings } : {}),
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`ElevenLabs ${res.status}: ${body.slice(0, 300)}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const json = await res.json() as {
    audio_base64: string;
    alignment?: {
      characters: string[];
      character_start_times_seconds: number[];
      character_end_times_seconds: number[];
    };
  };
  const audio = Buffer.from(json.audio_base64, 'base64');
  let duration = audio.length / 16000;
  let alignment: CharacterAlignment | undefined;
  if (json.alignment?.character_end_times_seconds?.length) {
    duration = json.alignment.character_end_times_seconds[json.alignment.character_end_times_seconds.length - 1];
    alignment = {
      characters: json.alignment.characters,
      startTimes: json.alignment.character_start_times_seconds,
      endTimes: json.alignment.character_end_times_seconds,
    };
  }
  return { audio, duration, alignment };
};

export async function probeDuration(filePath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync(await resolveFfprobe(), [
      '-v', 'quiet', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', filePath,
    ]);
    const d = parseFloat(stdout.trim());
    return Number.isFinite(d) ? d : null;
  } catch {
    return null;
  }
}

export async function withRetry<T>(fn: () => Promise<T>, maxAttempts: number, log?: (l: string) => void): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const status = (err as { status?: number }).status;
      if (status && status >= 400 && status < 500 && status !== 429) throw err;
      if (attempt < maxAttempts) {
        const backoff = (status === 429 ? 2000 : 500) * 2 ** (attempt - 1);
        log?.(`    retry ${attempt}/${maxAttempts - 1} in ${backoff}ms: ${(err as Error).message}`);
        await new Promise(r => setTimeout(r, backoff));
      }
    }
  }
  throw lastErr;
}

async function mapWithConcurrency<I, O>(items: I[], limit: number, fn: (item: I, i: number) => Promise<O>): Promise<O[]> {
  const out: O[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function generateNarration(
  script: NormalizedScript,
  clipsDir: string,
  opts: GenerateNarrationOptions = {},
): Promise<NarrationManifest> {
  const log = opts.log || (() => {});
  const config = script.narration || {};
  const provider = resolveTtsProvider(opts.provider || config.provider);
  const voiceId = provider === 'kokoro'
    ? (opts.voiceId || config.voiceId || process.env.AVF_KOKORO_VOICE || DEFAULT_KOKORO_VOICE)
    : (opts.voiceId || config.voiceId || process.env.ELEVENLABS_VOICE_ID || '');
  const modelId = provider === 'kokoro'
    ? (opts.modelId || config.modelId || KOKORO_MODEL_ID)
    : (opts.modelId || config.modelId || DEFAULT_MODEL);
  const segmentGap = config.segmentGap ?? 0.8;
  const dtype = provider === 'kokoro' ? resolveKokoroDtype() : undefined;
  const apiKey = opts.apiKey || process.env.ELEVENLABS_API_KEY || '';
  const fetcher = opts.fetcher || (provider === 'kokoro' ? createKokoroFetcher({ dtype, log }) : elevenLabsFetcher);
  const cache = new ContentCache('tts', opts.cache);

  fs.mkdirSync(clipsDir, { recursive: true });

  const narrated = script.segments.filter(s => s.narration && s.narration.trim().length > 0);
  if (narrated.length > 0 && !voiceId) {
    throw new Error('No voice ID: set narration.voiceId in the script or ELEVENLABS_VOICE_ID in the environment.');
  }

  const concurrency = opts.concurrency ?? (provider === 'kokoro' ? 1 : 4);
  const clips = await mapWithConcurrency(script.segments, concurrency, async (segment, i) => {
    const timing = (segment.timing === 'before' ? 'before' : 'during') as 'during' | 'before';
    const file = `seg_${i}.mp3`;
    const clipPath = path.join(clipsDir, file);
    const text = (segment.narration || '').trim();

    if (!text) {
      return { index: i, text: '', duration: 0, file, timing } satisfies NarrationClip;
    }

    const req: TtsRequest = {
      text,
      voiceId,
      modelId,
      outputFormat: DEFAULT_FORMAT,
      provider,
      ...(dtype ? { dtype } : {}),
    };
    const key = clipCacheKey(req);

    if (cache.has(key, '.mp3')) {
      const meta = cache.readJson<{ duration: number; alignment?: CharacterAlignment }>(key);
      cache.copyTo(key, clipPath, '.mp3');
      const duration = meta?.duration ?? (await probeDuration(clipPath)) ?? 0;
      log(`  [${i}] cache hit (${duration.toFixed(2)}s) "${text.slice(0, 50)}"`);
      return { index: i, text, duration, file, timing, alignment: meta?.alignment, cached: true } satisfies NarrationClip;
    }

    if (provider === 'elevenlabs' && !apiKey) {
      throw new Error('ELEVENLABS_API_KEY is not set and the clip is not cached (or use Kokoro-82M via AVF_TTS_PROVIDER=kokoro / provider: "kokoro").');
    }

    log(`  [${i}] generating (${provider}) "${text.slice(0, 50)}"`);
    const result = await withRetry(() => fetcher(req, apiKey), opts.maxAttempts ?? 3, log);

    fs.writeFileSync(clipPath, result.audio);
    const duration = (await probeDuration(clipPath)) ?? result.duration;
    cache.put(key, result.audio, '.mp3');
    cache.put(key, JSON.stringify({ duration, alignment: result.alignment }), '.json');
    log(`    -> ${duration.toFixed(2)}s (${Math.round(result.audio.length / 1024)}KB)`);
    return { index: i, text, duration, file, timing, alignment: result.alignment } satisfies NarrationClip;
  });

  const manifest: NarrationManifest = { provider, voiceId, modelId, segmentGap, clips };
  fs.writeFileSync(path.join(clipsDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}
