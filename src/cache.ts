import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function sha256(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(value, function replacer(_key, val) {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(val).sort()) sorted[k] = (val as Record<string, unknown>)[k];
      return sorted;
    }
    return val;
  });
}

export function hashObject(value: unknown): string {
  return sha256(stableStringify(value));
}

export interface CacheOptions {
  dir?: string;
}

export class ContentCache {
  readonly root: string;

  constructor(namespace: string, opts: CacheOptions = {}) {
    const base = opts.dir
      || process.env.AVF_CACHE_DIR
      || process.env.DEMO_ENGINE_CACHE_DIR
      || path.join(os.homedir(), '.cache', 'agent-video-framework');
    this.root = path.join(base, namespace);
  }

  pathFor(key: string, ext = ''): string {
    return path.join(this.root, key.slice(0, 2), key + ext);
  }

  has(key: string, ext = ''): boolean {
    try {
      const st = fs.statSync(this.pathFor(key, ext));
      return st.isFile() && st.size > 0;
    } catch {
      return false;
    }
  }

  copyTo(key: string, dest: string, ext = ''): boolean {
    const src = this.pathFor(key, ext);
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
      return true;
    } catch {
      return false;
    }
  }

  put(key: string, data: Buffer | string, ext = ''): string {
    const dest = this.pathFor(key, ext);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = dest + `.tmp-${process.pid}`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, dest);
    return dest;
  }

  putFile(key: string, srcPath: string, ext = ''): string {
    const dest = this.pathFor(key, ext);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = dest + `.tmp-${process.pid}`;
    fs.copyFileSync(srcPath, tmp);
    fs.renameSync(tmp, dest);
    return dest;
  }

  readJson<T>(key: string, ext = '.json'): T | null {
    try {
      return JSON.parse(fs.readFileSync(this.pathFor(key, ext), 'utf8')) as T;
    } catch {
      return null;
    }
  }
}

export interface CompileSpec {
  sources: string[];
  compiler?: string;
  flags?: string[];
}

export interface CompileResult {
  binaryPath: string;
  cached: boolean;
  key: string;
}

export function compileCacheKey(spec: CompileSpec, compilerVersion: string): string {
  const sourceHashes = [...spec.sources]
    .sort()
    .map(p => ({ p: path.basename(p), h: sha256(fs.readFileSync(p)) }));
  return hashObject({
    sources: sourceHashes,
    compiler: spec.compiler || 'swiftc',
    flags: spec.flags || [],
    compilerVersion,
  });
}

export function compilerVersion(compiler: string): string {
  try {
    return execFileSync(compiler, ['--version'], { encoding: 'utf8' }).trim().split('\n')[0];
  } catch {
    return 'unknown';
  }
}

export function ensureCompiled(spec: CompileSpec, opts: CacheOptions = {}): CompileResult {
  const compiler = spec.compiler || 'swiftc';
  const cache = new ContentCache('bin', opts);
  const key = compileCacheKey(spec, compilerVersion(compiler));
  const binaryPath = cache.pathFor(key);

  if (cache.has(key)) {
    return { binaryPath, cached: true, key };
  }

  fs.mkdirSync(path.dirname(binaryPath), { recursive: true });
  const tmpOut = binaryPath + `.tmp-${process.pid}`;
  const args = [...spec.sources, '-o', tmpOut, ...(spec.flags || [])];
  const res = spawnSync(compiler, args, { encoding: 'utf8' });
  if (res.status !== 0) {
    try { fs.unlinkSync(tmpOut); } catch {}
    throw new Error(`${compiler} failed (${res.status}): ${(res.stderr || res.stdout || '').slice(-2000)}`);
  }
  fs.renameSync(tmpOut, binaryPath);
  fs.chmodSync(binaryPath, 0o755);
  return { binaryPath, cached: false, key };
}
