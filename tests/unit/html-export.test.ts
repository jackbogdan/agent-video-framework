import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportPlayableHtml, buildPlayerHtml } from '../../src/keynote/html-export.js';
import { planFilm } from '../../src/keynote/plan.js';
import { phraseTimes } from '../../src/keynote/render.js';
import type { Film } from '../../src/keynote/film.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avf-html-export-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Playable HTML export & conditional subtitle safe-zone', () => {
  it('only applies upward subtitle safe-zone offsets in stage.css when html.subtitle-safe is set', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'src/keynote/stage/stage.css'), 'utf8');
    expect(css).toContain('html.subtitle-safe .bento-grid');
    expect(css).toContain('html.subtitle-safe .bars');
    expect(css).toContain('html.subtitle-safe .diag-wrap');
    expect(css).toContain('html.subtitle-safe .tri-wrap');
    expect(css).toContain('html.subtitle-safe .recap-frame');
    // Default bento grid uses balanced vertical insets
    expect(css).toMatch(/\.bento-grid\s*\{[^}]*top:\s*calc\(var\(--h\)\s*\*\s*0\.056\)[^}]*bottom:\s*calc\(var\(--h\)\s*\*\s*0\.056\)/);
  });

  it('exports a self-contained playable HTML player with stitched assets and inline bundle', async () => {
    const iconFile = path.join(tmpDir, 'logo.svg');
    fs.writeFileSync(iconFile, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#f05336"/></svg>');
    const clipsDir = path.join(tmpDir, 'narration');
    fs.mkdirSync(clipsDir, { recursive: true });
    fs.writeFileSync(path.join(clipsDir, 'line_act_0.mp3'), Buffer.from('fake-mp3-data'));

    const film: Film = {
      format: 'keynote',
      title: 'Test Code Film',
      theme: { mode: 'light', surfaceStyle: 'editorial', background: '#F5F1E8', accentA: '#F05336' },
      acts: [
        {
          id: 'open',
          kind: 'open',
          backdrop: 'brand',
          script: '{title} Meet Test Film. {bars} Fast and clear.',
          shots: [
            { id: 'title', type: 'title', icon: 'logo.svg', text: 'Test Film' },
            {
              id: 'bars',
              type: 'motion',
              template: 'bars',
              in: 'dissolve',
              title: 'Performance',
              items: [{ label: 'HTML Player', value: 100, display: '60fps' }],
            },
          ],
        },
      ],
    };

    const plan = planFilm(film, { media: new Map(), telemetry: new Map(), clips: new Map() });
    const outDir = path.join(tmpDir, 'out');
    const res = await exportPlayableHtml({
      film,
      plan,
      baseDir: tmpDir,
      outputDir: outDir,
      clipsDir,
      voiced: [{ key: 'act:0', text: 'Meet Test Film.', file: 'line_act_0.mp3', duration: 2.5, cached: true }],
      placed: [{ at: 0.8, line: { key: 'act:0', text: 'Meet Test Film.', file: 'line_act_0.mp3', duration: 2.5, cached: true } }],
      cues: [{ start: 0.8, end: 3.3, text: 'Meet Test Film.', words: [] }],
      subtitleSafeZone: false,
      defaultCaptionsOn: false,
      voiceMeta: { provider: 'kokoro', voiceId: 'af_heart', dtype: 'fp32' },
      phraseTimesFn: phraseTimes,
    });

    expect(fs.existsSync(res.indexPath)).toBe(true);
    expect(fs.existsSync(res.bundlePath)).toBe(true);
    expect(fs.existsSync(path.join(res.dir, 'stage.css'))).toBe(true);
    expect(fs.existsSync(path.join(res.dir, 'stage.js'))).toBe(true);
    expect(fs.existsSync(path.join(res.dir, 'player.js'))).toBe(true);

    const bundle = JSON.parse(fs.readFileSync(res.bundlePath, 'utf8'));
    expect(bundle.subtitleSafeZone).toBe(false);
    expect(bundle.defaultCaptionsOn).toBe(false);
    expect(bundle.chapters).toHaveLength(1);
    expect(bundle.chapters[0].title).toBe('Test Film');
    expect(bundle.audio).toHaveLength(1);
    expect(bundle.shotSources).toHaveLength(2);
    expect(bundle.assets.some((a: { role: string }) => a.role === 'icon')).toBe(true);
    expect(bundle.assets.some((a: { role: string }) => a.role === 'audio')).toBe(true);
    for (const a of bundle.assets) {
      expect(fs.existsSync(path.join(res.dir, a.bundlePath))).toBe(true);
    }

    const html = fs.readFileSync(res.indexPath, 'utf8');
    expect(html).toContain('id="avf-bundle"');
    expect(html).toContain('Inspect Stitch');
    expect(html).toContain('scrubberChapters');
    const playerJs = fs.readFileSync(path.join(res.dir, 'player.js'), 'utf8');
    expect(playerJs).toContain('preservesPitch');
    expect(playerJs).toContain('activeAudio.at + activeAudio.el.currentTime');
  });

  it('escapes closing script tags safely inside inline bundle JSON', () => {
    const html = buildPlayerHtml('Demo', JSON.stringify({ text: '</script><script>alert(1)</script>' }));
    expect(html).not.toContain('</script><script>alert(1)');
    expect(html).toContain('<\\/script>');
  });
});
