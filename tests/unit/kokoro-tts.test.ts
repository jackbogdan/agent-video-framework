import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildWeightedAlignment,
  splitIntoSpeechChunks,
  DEFAULT_KOKORO_VOICE,
  KOKORO_MODEL_ID,
} from '../../src/kokoro.js';
import { clipCacheKey, generateNarration, resolveTtsProvider, type TtsFetcher } from '../../src/tts.js';
import { voiceLines } from '../../src/keynote/voice.js';
import { takeFromAlignment } from '../../src/keynote/plan.js';
import { alignmentToWords, buildCues, buildSrt } from '../../src/compositor.js';
import { normalizeScript } from '../../src/schema.js';

let tmpRoot: string;
let cacheDir: string;
let clipsDir: string;

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'avf-kokoro-test-'));
  cacheDir = path.join(tmpRoot, 'cache');
  clipsDir = path.join(tmpRoot, 'clips');
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  delete process.env.AVF_TTS_PROVIDER;
});

describe('splitIntoSpeechChunks', () => {
  it('keeps short text as one chunk and splits multi-sentence text above maxChars', () => {
    expect(splitIntoSpeechChunks('Hello world. Welcome to Quilt.')).toEqual([
      'Hello world. Welcome to Quilt.',
    ]);
    expect(splitIntoSpeechChunks('Hello world. Welcome to Quilt.', 20)).toEqual([
      'Hello world.',
      'Welcome to Quilt.',
    ]);
  });

  it('splits long sentences cleanly under the max character cap', () => {
    const longSentence =
      'Quilt orchestrates autonomous engineering agents across repositories, ' +
      'automatically verifying pull requests against your product quality charter, ' +
      'catching regressions with real browser checks, and streaming transparent progress ' +
      'back to your team without needing any manual babysitting or context switching.';
    const chunks = splitIntoSpeechChunks(longSentence, 120);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(120);
      expect(c.trim().length).toBeGreaterThan(0);
    }
    expect(chunks.join(' ')).toContain('Quilt orchestrates');
    expect(chunks.join(' ')).toContain('context switching.');
  });
});

describe('buildWeightedAlignment', () => {
  it('builds monotonic character timings anchored to real chunk boundaries', () => {
    const fullText = 'Meet Quilt. It ships verified software.';
    const chunks = [
      { text: 'Meet Quilt.', startSec: 0, durationSec: 1.2 },
      { text: 'It ships verified software.', startSec: 1.4, durationSec: 2.1 },
    ];
    const alignment = buildWeightedAlignment(chunks, fullText);

    expect(alignment.characters.join('')).toBe(fullText);
    expect(alignment.startTimes).toHaveLength(fullText.length);
    expect(alignment.endTimes).toHaveLength(fullText.length);

    // Every character has non-decreasing timestamps
    for (let i = 0; i < fullText.length; i++) {
      expect(alignment.endTimes[i]).toBeGreaterThanOrEqual(alignment.startTimes[i]);
      if (i > 0) {
        expect(alignment.startTimes[i]).toBeGreaterThanOrEqual(alignment.startTimes[i - 1] - 1e-6);
      }
    }

    // Second sentence starts at chunk 2 start (1.4s)
    const idxSecond = fullText.indexOf('It');
    expect(alignment.startTimes[idxSecond]).toBeCloseTo(1.4, 2);

    // Compatible with alignmentToWords, buildSrt, and takeFromAlignment
    const clip = { index: 0, text: fullText, duration: 3.5, file: 'a.mp3', timing: 'during' as const, alignment };
    const words = alignmentToWords(clip);
    expect(words.map(w => w.word)).toEqual(['Meet', 'Quilt.', 'It', 'ships', 'verified', 'software.']);

    const cues = buildCues(
      { segments: [], audio: [{ clipIndex: 0, file: 'a.mp3', at: 0.5, duration: 3.5 }], totalDuration: 4.5 },
      {
        voiceId: DEFAULT_KOKORO_VOICE,
        modelId: KOKORO_MODEL_ID,
        segmentGap: 0,
        clips: [clip],
      },
    );
    const srt = buildSrt(cues);
    expect(srt).toContain('00:00:00,');
    expect(srt).toContain('Meet Quilt.');

    const take = takeFromAlignment('Meet Quilt. {demo} It ships verified software.', 3.5, alignment);
    const demoCue = take.cues.find(c => c.ref === 'demo');
    expect(demoCue).toBeDefined();
    expect(demoCue!.t).toBeGreaterThanOrEqual(1.3);
    expect(demoCue!.t).toBeLessThanOrEqual(1.5);
  });
});

describe('resolveTtsProvider & cache keys', () => {
  it('defaults to elevenlabs, respects env and explicit override', () => {
    expect(resolveTtsProvider()).toBe('elevenlabs');
    process.env.AVF_TTS_PROVIDER = 'kokoro';
    expect(resolveTtsProvider()).toBe('kokoro');
    expect(resolveTtsProvider('elevenlabs')).toBe('elevenlabs');
    expect(() => resolveTtsProvider('unknown-tts')).toThrow(/Unsupported TTS provider/);
  });

  it('preserves existing elevenlabs cache keys while isolating kokoro keys and dtypes', () => {
    const base = { text: 'Hello', voiceId: 'v1', modelId: 'm1', outputFormat: 'mp3' };
    expect(clipCacheKey(base)).toBe(clipCacheKey({ ...base, provider: 'elevenlabs' }));
    expect(clipCacheKey(base)).not.toBe(clipCacheKey({ ...base, provider: 'kokoro' }));
    expect(clipCacheKey({ ...base, provider: 'kokoro' })).toBe(clipCacheKey({ ...base, provider: 'kokoro', dtype: 'fp32' }));
    expect(clipCacheKey({ ...base, provider: 'kokoro', dtype: 'fp32' })).not.toBe(clipCacheKey({ ...base, provider: 'kokoro', dtype: 'q8' }));
  });
});

describe('Kokoro provider routing without API keys', () => {
  it('generates walkthrough narration with provider: kokoro and no ELEVENLABS_API_KEY', async () => {
    const prevKey = process.env.ELEVENLABS_API_KEY;
    delete process.env.ELEVENLABS_API_KEY;
    try {
      const seen: Array<{ provider?: string; voiceId: string; modelId: string }> = [];
      const mockFetcher: TtsFetcher = async (req) => {
        seen.push({ provider: req.provider, voiceId: req.voiceId, modelId: req.modelId });
        return {
          audio: Buffer.from('fake-mp3'),
          duration: 1.5,
          alignment: buildWeightedAlignment([{ text: req.text, startSec: 0, durationSec: 1.5 }], req.text),
        };
      };

      const script = normalizeScript({
        platform: 'web',
        url: 'http://localhost:3000',
        narration: { provider: 'kokoro', voiceId: 'am_michael' },
        segments: [{ narration: 'Local offline voiceover works.', actions: [] }],
      });

      const manifest = await generateNarration(script, clipsDir, {
        fetcher: mockFetcher,
        cache: { dir: cacheDir },
      });

      expect(manifest.provider).toBe('kokoro');
      expect(manifest.voiceId).toBe('am_michael');
      expect(manifest.modelId).toBe(KOKORO_MODEL_ID);
      expect(seen).toEqual([{ provider: 'kokoro', voiceId: 'am_michael', modelId: KOKORO_MODEL_ID }]);
      expect(fs.existsSync(path.join(clipsDir, 'seg_0.mp3'))).toBe(true);
    } finally {
      if (prevKey !== undefined) process.env.ELEVENLABS_API_KEY = prevKey;
    }
  });

  it('voices keynote lines with provider: kokoro and no ELEVENLABS_API_KEY', async () => {
    const prevKey = process.env.ELEVENLABS_API_KEY;
    delete process.env.ELEVENLABS_API_KEY;
    try {
      let calls = 0;
      const mockFetcher: TtsFetcher = async (req) => {
        calls++;
        return {
          audio: Buffer.from(`mp3:${req.text}`),
          duration: 2.0,
          alignment: buildWeightedAlignment([{ text: req.text, startSec: 0, durationSec: 2.0 }], req.text),
        };
      };

      const voiced1 = await voiceLines([{ key: 'act_0', text: 'Meet Quilt.', shotIndex: 0, lineIndex: 0 }], clipsDir, {
        provider: 'kokoro',
        voiceId: 'am_michael',
        fetcher: mockFetcher,
        cache: { dir: cacheDir },
      });
      expect(calls).toBe(1);
      expect(voiced1[0].cached).toBe(false);
      expect(voiced1[0].duration).toBe(2.0);
      expect(voiced1[0].alignment?.characters.join('')).toBe('Meet Quilt.');

      // Second run hits content cache
      const voiced2 = await voiceLines([{ key: 'act_0', text: 'Meet Quilt.', shotIndex: 0, lineIndex: 0 }], path.join(tmpRoot, 'clips-2'), {
        provider: 'kokoro',
        voiceId: 'am_michael',
        fetcher: mockFetcher,
        cache: { dir: cacheDir },
      });
      expect(calls).toBe(1);
      expect(voiced2[0].cached).toBe(true);
    } finally {
      if (prevKey !== undefined) process.env.ELEVENLABS_API_KEY = prevKey;
    }
  });
});
