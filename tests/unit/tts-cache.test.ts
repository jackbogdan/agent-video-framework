import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clipCacheKey, generateNarration, type TtsFetcher } from '../../src/tts.js';
import { normalizeScript } from '../../src/schema.js';

let tmpRoot: string;
let cacheDir: string;
let clipsDir: string;

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-engine-tts-'));
  cacheDir = path.join(tmpRoot, 'cache');
  clipsDir = path.join(tmpRoot, 'clips');
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const script = (narrations: string[]) => normalizeScript({
  platform: 'web',
  url: 'http://x',
  narration: { voiceId: 'voice-1' },
  segments: narrations.map(n => ({ narration: n, actions: [] })),
});

function countingFetcher(): { fetcher: TtsFetcher; calls: string[] } {
  const calls: string[] = [];
  const fetcher: TtsFetcher = async (req) => {
    calls.push(req.text);
    return { audio: Buffer.from(`audio:${req.text}`), duration: req.text.length / 10 };
  };
  return { fetcher, calls };
}

describe('clipCacheKey', () => {
  it('is stable for identical requests and distinct across text/voice/model', () => {
    const base = { text: 'Hi', voiceId: 'v1', modelId: 'm1', outputFormat: 'mp3' };
    expect(clipCacheKey(base)).toBe(clipCacheKey({ ...base }));
    expect(clipCacheKey(base)).not.toBe(clipCacheKey({ ...base, text: 'Hi!' }));
    expect(clipCacheKey(base)).not.toBe(clipCacheKey({ ...base, voiceId: 'v2' }));
    expect(clipCacheKey(base)).not.toBe(clipCacheKey({ ...base, modelId: 'm2' }));
  });
});

describe('generateNarration', () => {
  it('generates clips and writes a manifest', async () => {
    const { fetcher, calls } = countingFetcher();
    const m = await generateNarration(script(['First line', 'Second line']), clipsDir, {
      apiKey: 'k', fetcher, cache: { dir: cacheDir },
    });
    expect(calls).toHaveLength(2);
    expect(m.clips).toHaveLength(2);
    expect(fs.existsSync(path.join(clipsDir, 'seg_0.mp3'))).toBe(true);
    expect(fs.existsSync(path.join(clipsDir, 'manifest.json'))).toBe(true);
  });

  it('never refetches a cached line — across runs and output dirs', async () => {
    const { fetcher, calls } = countingFetcher();
    await generateNarration(script(['Same line']), clipsDir, { apiKey: 'k', fetcher, cache: { dir: cacheDir } });
    expect(calls).toHaveLength(1);

    const otherClips = path.join(tmpRoot, 'clips-2');
    const m2 = await generateNarration(script(['Same line']), otherClips, { apiKey: 'k', fetcher, cache: { dir: cacheDir } });
    expect(calls).toHaveLength(1);
    expect(m2.clips[0].cached).toBe(true);
    expect(fs.existsSync(path.join(otherClips, 'seg_0.mp3'))).toBe(true);
  });

  it('works without an API key when every line is cached', async () => {
    const { fetcher } = countingFetcher();
    await generateNarration(script(['Warm line']), clipsDir, { apiKey: 'k', fetcher, cache: { dir: cacheDir } });

    const failing: TtsFetcher = async () => { throw new Error('network should not be hit'); };
    const m = await generateNarration(script(['Warm line']), path.join(tmpRoot, 'clips-3'), {
      apiKey: '', fetcher: failing, cache: { dir: cacheDir },
    });
    expect(m.clips[0].cached).toBe(true);
  });

  it('retries transient failures with backoff', async () => {
    let attempts = 0;
    const flaky: TtsFetcher = async (req) => {
      attempts++;
      if (attempts < 3) {
        const err = new Error('503') as Error & { status?: number };
        err.status = 503;
        throw err;
      }
      return { audio: Buffer.from('ok'), duration: 1 };
    };
    const m = await generateNarration(script(['Flaky line']), clipsDir, {
      apiKey: 'k', fetcher: flaky, cache: { dir: cacheDir }, maxAttempts: 3,
    });
    expect(attempts).toBe(3);
    expect(m.clips[0].duration).toBeGreaterThan(0);
  });

  it('does not retry hard 4xx failures', async () => {
    let attempts = 0;
    const unauthorized: TtsFetcher = async () => {
      attempts++;
      const err = new Error('401') as Error & { status?: number };
      err.status = 401;
      throw err;
    };
    await expect(generateNarration(script(['Nope']), clipsDir, {
      apiKey: 'k', fetcher: unauthorized, cache: { dir: cacheDir }, maxAttempts: 3,
    })).rejects.toThrow('401');
    expect(attempts).toBe(1);
  });

  it('runs clip generation in parallel up to the concurrency cap', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const slow: TtsFetcher = async (req) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(r => setTimeout(r, 30));
      inFlight--;
      return { audio: Buffer.from(req.text), duration: 1 };
    };
    await generateNarration(script(['a', 'b', 'c', 'd', 'e', 'f']), clipsDir, {
      apiKey: 'k', fetcher: slow, cache: { dir: cacheDir }, concurrency: 3,
    });
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(3);
  });

  it('skips segments without narration', async () => {
    const { fetcher, calls } = countingFetcher();
    const m = await generateNarration(script(['Spoken', '']), clipsDir, {
      apiKey: 'k', fetcher, cache: { dir: cacheDir },
    });
    expect(calls).toHaveLength(1);
    expect(m.clips[1].duration).toBe(0);
  });
});
