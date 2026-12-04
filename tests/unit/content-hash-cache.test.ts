import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ContentCache, compileCacheKey, hashObject, stableStringify } from '../../src/cache.js';

let tmpRoot: string;

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-engine-cache-'));
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('stableStringify / hashObject', () => {
  it('is key-order independent', () => {
    expect(stableStringify({ a: 1, b: { c: 2, d: 3 } }))
      .toBe(stableStringify({ b: { d: 3, c: 2 }, a: 1 }));
    expect(hashObject({ x: [1, 2] })).toBe(hashObject({ x: [1, 2] }));
  });

  it('distinguishes array order (action order matters)', () => {
    expect(hashObject({ x: [1, 2] })).not.toBe(hashObject({ x: [2, 1] }));
  });
});

describe('ContentCache', () => {
  it('round-trips bytes and files', () => {
    const cache = new ContentCache('test', { dir: tmpRoot });
    expect(cache.has('k1', '.bin')).toBe(false);
    cache.put('k1', Buffer.from('hello'), '.bin');
    expect(cache.has('k1', '.bin')).toBe(true);

    const dest = path.join(tmpRoot, 'out', 'copy.bin');
    expect(cache.copyTo('k1', dest, '.bin')).toBe(true);
    expect(fs.readFileSync(dest, 'utf8')).toBe('hello');
  });

  it('reads JSON metadata next to blobs', () => {
    const cache = new ContentCache('test', { dir: tmpRoot });
    cache.put('k2', JSON.stringify({ duration: 4.2 }), '.json');
    expect(cache.readJson<{ duration: number }>('k2')).toEqual({ duration: 4.2 });
    expect(cache.readJson('missing')).toBeNull();
  });

  it('treats empty files as misses', () => {
    const cache = new ContentCache('test', { dir: tmpRoot });
    const p = cache.pathFor('k3', '.bin');
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, '');
    expect(cache.has('k3', '.bin')).toBe(false);
  });
});

describe('compileCacheKey', () => {
  it('changes when a source file changes, not when it is merely touched', () => {
    const src = path.join(tmpRoot, 'a.swift');
    fs.writeFileSync(src, 'print(1)');
    const spec = { sources: [src], flags: ['-O'] };

    const k1 = compileCacheKey(spec, 'swiftc 6.0');
    fs.utimesSync(src, new Date(), new Date());
    expect(compileCacheKey(spec, 'swiftc 6.0')).toBe(k1);

    fs.writeFileSync(src, 'print(2)');
    expect(compileCacheKey(spec, 'swiftc 6.0')).not.toBe(k1);
  });

  it('changes with flags and compiler version', () => {
    const src = path.join(tmpRoot, 'b.swift');
    fs.writeFileSync(src, 'print(1)');
    const k = compileCacheKey({ sources: [src], flags: ['-O'] }, 'v1');
    expect(compileCacheKey({ sources: [src], flags: [] }, 'v1')).not.toBe(k);
    expect(compileCacheKey({ sources: [src], flags: ['-O'] }, 'v2')).not.toBe(k);
  });

  it('is order-insensitive across source file lists', () => {
    const a = path.join(tmpRoot, 'c1.swift');
    const b = path.join(tmpRoot, 'c2.swift');
    fs.writeFileSync(a, 'A');
    fs.writeFileSync(b, 'B');
    expect(compileCacheKey({ sources: [a, b] }, 'v1')).toBe(compileCacheKey({ sources: [b, a] }, 'v1'));
  });
});
