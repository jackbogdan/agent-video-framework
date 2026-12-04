import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const resolved = new Map<string, string>();

function cacheDirCandidates(name: string): string[] {
  const out: string[] = [];
  const roots = new Set<string>();
  for (const start of [process.cwd(), path.dirname(fileURLToPath(import.meta.url))]) {
    let dir = start;
    for (let i = 0; i < 8; i++) {
      roots.add(dir);
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  for (const root of roots) {
    out.push(path.join(root, 'node_modules', '.cache', 'demo-engine', name));
  }
  return out;
}

async function works(bin: string): Promise<boolean> {
  try {
    await execFileAsync(bin, ['-version'], { timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

async function resolveBinary(name: 'ffmpeg' | 'ffprobe'): Promise<string> {
  const hit = resolved.get(name);
  if (hit) return hit;

  const envOverride = process.env[`DEMO_ENGINE_${name.toUpperCase()}`];
  const candidates = [
    ...(envOverride ? [envOverride] : []),
    name,
    `/opt/homebrew/bin/${name}`,
    ...cacheDirCandidates(name).filter(p => fs.existsSync(p)),
    `/usr/local/bin/${name}`,
  ];

  for (const candidate of candidates) {
    if (await works(candidate)) {
      resolved.set(name, candidate);
      return candidate;
    }
  }

  throw new Error(
    `No working ${name} binary found (tried: ${candidates.join(', ')}). ` +
    `A binary may exist but fail to execute on this CPU (e.g. an Intel build without Rosetta). ` +
    `Set DEMO_ENGINE_${name.toUpperCase()} to a working binary, or drop a static arm64 build at ` +
    `node_modules/.cache/demo-engine/${name}.`,
  );
}

export const resolveFfmpeg = (): Promise<string> => resolveBinary('ffmpeg');
export const resolveFfprobe = (): Promise<string> => resolveBinary('ffprobe');
