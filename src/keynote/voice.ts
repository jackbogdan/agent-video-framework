import fs from 'node:fs';
import path from 'node:path';
import { ContentCache, type CacheOptions } from '../cache.js';
import { clipCacheKey, elevenLabsFetcher, probeDuration, withRetry, type CharacterAlignment, type TtsFetcher, type TtsRequest, type VoiceSettings } from '../tts.js';
import type { NarrationLine } from './plan.js';

export const PRESENTER_MODEL = 'eleven_v4';

export const PRESENTER_SETTINGS: VoiceSettings = {
  stability: 0.42,
  similarity_boost: 0.8,
  style: 0.18,
  use_speaker_boost: true,
};

export interface VoicedLine {
  key: string;
  text: string;
  file: string;
  duration: number;
  alignment?: CharacterAlignment;
  cached: boolean;
}

export interface VoiceOptions {
  voiceId: string;
  modelId?: string;
  settings?: VoiceSettings;
  apiKey?: string;
  fetcher?: TtsFetcher;
  cache?: CacheOptions;
  concurrency?: number;
  log?: (line: string) => void;
}

export async function voiceLines(lines: NarrationLine[], outDir: string, opts: VoiceOptions): Promise<VoicedLine[]> {
  const log = opts.log || (() => {});
  const cache = new ContentCache('tts', opts.cache);
  const fetcher = opts.fetcher || elevenLabsFetcher;
  const apiKey = opts.apiKey || process.env.ELEVENLABS_API_KEY || '';
  fs.mkdirSync(outDir, { recursive: true });

  const out: VoicedLine[] = new Array(lines.length);
  let next = 0;
  const worker = async () => {
    while (next < lines.length) {
      const i = next++;
      const line = lines[i];
      const req: TtsRequest = {
        text: line.text,
        voiceId: opts.voiceId,
        modelId: opts.modelId || PRESENTER_MODEL,
        outputFormat: 'mp3_44100_128',
        previousText: lines[i - 1]?.text,
        nextText: lines[i + 1]?.text,
        voiceSettings: opts.settings || PRESENTER_SETTINGS,
      };
      const key = clipCacheKey(req);
      const file = `line_${line.key.replace(':', '_')}.mp3`;
      const dest = path.join(outDir, file);
      if (cache.has(key, '.mp3')) {
        cache.copyTo(key, dest, '.mp3');
        const meta = cache.readJson<{ duration: number; alignment?: CharacterAlignment }>(key);
        out[i] = { key: line.key, text: line.text, file, duration: meta?.duration ?? (await probeDuration(dest)) ?? 0, alignment: meta?.alignment, cached: true };
        continue;
      }
      if (!apiKey) throw new Error('ELEVENLABS_API_KEY is not set and the line is not cached.');
      log(`  voicing "${line.text.slice(0, 60)}"`);
      const result = await withRetry(() => fetcher(req, apiKey), 6, log);
      fs.writeFileSync(dest, result.audio);
      const duration = (await probeDuration(dest)) ?? result.duration;
      cache.put(key, result.audio, '.mp3');
      cache.put(key, JSON.stringify({ duration, alignment: result.alignment }), '.json');
      out[i] = { key: line.key, text: line.text, file, duration, alignment: result.alignment, cached: false };
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 2, lines.length) }, worker));
  return out;
}
