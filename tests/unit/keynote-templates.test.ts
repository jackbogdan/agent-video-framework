import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateFilm, type Film } from '../../src/keynote/film.js';
import { planFilm } from '../../src/keynote/plan.js';
import { exportPlayableHtml } from '../../src/keynote/html-export.js';
import { phraseTimes, shotSettleTime } from '../../src/keynote/render.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOWCASE_PATH = path.join(REPO_ROOT, 'examples/keynote-formats-showcase/film.json');

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avf-keynote-tpl-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Keynote visual format templates (12 new/upgraded formats)', () => {
  const newMotionTemplates = [
    'compare', 'blueprint', 'routing', 'curve', 'layers', 'reflow',
    'agenda', 'rsvp', 'showcase', 'matrix', 'strip',
  ] as const;

  it('validates examples/keynote-formats-showcase/film.json with zero errors and zero style warnings', () => {
    const film = JSON.parse(fs.readFileSync(SHOWCASE_PATH, 'utf8')) as Film;
    const { ok, issues } = validateFilm(film);
    expect(ok).toBe(true);
    expect(issues).toEqual([]);
  });

  it('registers all 11 new motion templates and recap lineup layout in stage.js and stage.css', () => {
    const stageJs = fs.readFileSync(path.join(REPO_ROOT, 'src/keynote/stage/stage.js'), 'utf8');
    const stageCss = fs.readFileSync(path.join(REPO_ROOT, 'src/keynote/stage/stage.css'), 'utf8');
    for (const tpl of newMotionTemplates) {
      expect(stageJs).toContain(`s.data.template === '${tpl}'`);
    }
    expect(stageJs).toContain("s.data.layout === 'lineup'");
    expect(stageCss).toContain('.ak-stage');
    expect(stageCss).toContain('html.subtitle-safe .ak-stage');
    expect(stageCss).toContain('.recap-lineup-cam');
  });

  it('exports the full 12-format showcase into a playable HTML player with deep-link ?t= support', async () => {
    const film = JSON.parse(fs.readFileSync(SHOWCASE_PATH, 'utf8')) as Film;
    const plan = planFilm(film, { media: new Map(), telemetry: new Map(), clips: new Map() });
    const outDir = path.join(tmpDir, 'out');
    const res = await exportPlayableHtml({
      film,
      plan,
      baseDir: path.dirname(SHOWCASE_PATH),
      outputDir: outDir,
      clipsDir: tmpDir,
      voiced: [],
      placed: [],
      cues: [],
      subtitleSafeZone: false,
      defaultCaptionsOn: false,
      phraseTimesFn: phraseTimes,
    });

    expect(fs.existsSync(res.indexPath)).toBe(true);
    const bundle = JSON.parse(fs.readFileSync(res.bundlePath, 'utf8'));
    expect(bundle.shots.length).toBe(13);
    const recapShot = bundle.shots.find((s: { type: string }) => s.type === 'recap');
    expect(recapShot.recap.length).toBe(3);

    const playerJs = fs.readFileSync(path.join(res.dir, 'player.js'), 'utf8');
    expect(playerJs).toContain("qs.get('t')");
    expect(playerJs).toContain("qs.get('autoplay')");
  });

  it('delays static frame dedupe past late voice-driven itemAt cues on diagram shots', () => {
    const settle = shotSettleTime(
      {
        id: 'pipe',
        type: 'motion',
        template: 'diagram',
        items: [{ label: 'A' }, { label: 'B' }, { label: 'C' }, { label: 'D' }],
      },
      [2.5, 4.7, 6.9, 9.1],
    );
    expect(settle).not.toBeNull();
    expect(settle!).toBeGreaterThanOrEqual(10.5);
  });
});
