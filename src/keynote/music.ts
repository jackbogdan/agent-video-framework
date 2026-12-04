import fs from 'node:fs';

export interface BedOptions {
  duration: number;
  bpm?: number;
  seed?: number;
  sampleRate?: number;
}

const SR = 48000;

const PROGRESSION: number[][] = [
  [-19, -7, -3, 0, 4, 9],
  [-22, -10, -3, 0, 2, 7],
  [-26, -14, -5, -2, 2, 6],
  [-24, -12, -5, 0, 2, 5],
];

const hz = (semi: number) => 440 * Math.pow(2, semi / 12);

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function renderBed(opts: BedOptions): Float32Array {
  const sr = opts.sampleRate ?? SR;
  const bpm = opts.bpm ?? 100;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const chordLen = bar * 2;
  const n = Math.ceil((opts.duration + 3) * sr);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const rand = mulberry32(opts.seed ?? 7);

  const chordCount = Math.ceil(n / sr / chordLen) + 1;
  for (let c = 0; c < chordCount; c++) {
    const notes = PROGRESSION[c % PROGRESSION.length];
    const t0 = c * chordLen;
    const start = Math.max(0, Math.floor((t0 - 0.8) * sr));
    const end = Math.min(n, Math.floor((t0 + chordLen + 1.6) * sr));
    notes.forEach((semi, vi) => {
      const f = hz(semi);
      const pan = semi < -15 ? 0 : (vi / (notes.length - 1)) * 0.8 - 0.4;
      for (const det of [-0.07, 0.07]) {
        const fd = f * Math.pow(2, det / 12);
        let ph = rand();
        let lp = 0;
        const cutoff = 1 - Math.exp((-2 * Math.PI * 900) / sr);
        for (let i = start; i < end; i++) {
          const t = i / sr - t0;
          const attack = Math.min(1, (t + 0.8) / 1.4);
          const release = t > chordLen ? Math.max(0, 1 - (t - chordLen) / 1.6) : 1;
          const env = Math.max(0, attack) * release;
          if (env <= 0) continue;
          ph += fd / sr;
          ph -= Math.floor(ph);
          const x = Math.sin(2 * Math.PI * ph) + 0.5 * Math.sin(4 * Math.PI * ph) + 0.25 * Math.sin(6 * Math.PI * ph) + 0.12 * Math.sin(8 * Math.PI * ph);
          lp += cutoff * (x - lp);
          const amp = (semi < -15 ? 0.05 : 0.028) * env;
          L[i] += lp * amp * (0.5 - pan * 0.5);
          R[i] += lp * amp * (0.5 + pan * 0.5);
        }
      }
    });
  }

  const eighth = beat / 2;
  const steps = Math.floor(n / sr / eighth);
  for (let k = 0; k < steps; k++) {
    const t0 = k * eighth;
    if (t0 < bar) continue;
    const chord = PROGRESSION[Math.floor(t0 / chordLen) % PROGRESSION.length];
    const upper = chord.slice(2).map(s => s + 12);
    const semi = upper[[0, 2, 1, 3, 2, 1, 3, 2][k % 8] % upper.length];
    const f = hz(semi);
    const vel = (k % 2 === 0 ? 1 : 0.7) * (0.85 + rand() * 0.15);
    const pan = k % 2 === 0 ? -0.25 : 0.25;
    const s0 = Math.floor(t0 * sr);
    const len = Math.floor(0.9 * sr);
    for (let j = 0; j < len && s0 + j < n; j++) {
      const t = j / sr;
      const env = Math.exp(-t / 0.22) * Math.min(1, t / 0.004);
      const x = Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t / 0.08);
      const v = x * env * 0.035 * vel;
      L[s0 + j] += v * (0.5 - pan * 0.5);
      R[s0 + j] += v * (0.5 + pan * 0.5);
    }
  }

  for (let k = 8; k * beat < n / sr; k++) {
    const t0 = k * beat;
    const chord = PROGRESSION[Math.floor(t0 / chordLen) % PROGRESSION.length];
    const f = hz(chord[0] + 12) / 2;
    const s0 = Math.floor(t0 * sr);
    for (let j = 0; j < 0.5 * sr && s0 + j < n; j++) {
      const t = j / sr;
      const v = Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.18) * Math.min(1, t / 0.01) * 0.07;
      L[s0 + j] += v;
      R[s0 + j] += v;
    }
  }

  const wetL = reverb(L, sr, [1557, 1617, 1491, 1422], [225, 556]);
  const wetR = reverb(R, sr, [1277, 1356, 1188, 1116], [341, 441]);

  const out = new Float32Array(n * 2);
  let peak = 1e-9;
  const fadeIn = 2.0 * sr;
  const fadeOutStart = opts.duration * sr - 2.5 * sr;
  for (let i = 0; i < n; i++) {
    let g = Math.min(1, i / fadeIn);
    if (i > fadeOutStart) g *= Math.max(0, 1 - (i - fadeOutStart) / (3.5 * sr));
    const l = (L[i] * 0.75 + wetL[i] * 0.45) * g;
    const r = (R[i] * 0.75 + wetR[i] * 0.45) * g;
    out[i * 2] = l;
    out[i * 2 + 1] = r;
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
  }
  const norm = 0.7 / peak;
  for (let i = 0; i < out.length; i++) out[i] *= norm;
  return out;
}

function reverb(x: Float32Array, sr: number, combs: number[], allpasses: number[]): Float32Array {
  const scale = sr / 44100;
  const y = new Float32Array(x.length);
  for (const d0 of combs) {
    const d = Math.floor(d0 * scale * 1.6);
    const buf = new Float32Array(d);
    let idx = 0;
    let lp = 0;
    for (let i = 0; i < x.length; i++) {
      const out = buf[idx];
      lp = out * 0.7 + lp * 0.3;
      buf[idx] = x[i] + lp * 0.84;
      y[i] += out * 0.25;
      idx = (idx + 1) % d;
    }
  }
  let z = y;
  for (const d0 of allpasses) {
    const d = Math.floor(d0 * scale);
    const buf = new Float32Array(d);
    const o = new Float32Array(z.length);
    let idx = 0;
    for (let i = 0; i < z.length; i++) {
      const b = buf[idx];
      const v = z[i] + b * 0.5;
      o[i] = b - v * 0.5;
      buf[idx] = v;
      idx = (idx + 1) % d;
    }
    z = o;
  }
  return z;
}

export function writeWav(file: string, interleaved: Float32Array, sampleRate = SR, channels = 2): void {
  const data = Buffer.alloc(interleaved.length * 2);
  for (let i = 0; i < interleaved.length; i++) {
    const s = Math.max(-1, Math.min(1, interleaved[i]));
    data.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
}
