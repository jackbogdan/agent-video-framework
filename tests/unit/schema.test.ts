import { describe, it, expect } from 'vitest';
import {
  actionIsOptional,
  normalizeScript,
  recordingFingerprint,
  validateScript,
  type DemoScript,
} from '../../src/schema.js';
import { hashObject } from '../../src/cache.js';

const base: DemoScript = {
  platform: 'web',
  url: 'http://localhost:3000',
  segments: [
    { narration: 'Hello', actions: [{ type: 'click', target: '[data-surface="sidebar"]' }] },
  ],
};

describe('validateScript', () => {
  it('accepts a minimal valid web script', () => {
    const v = validateScript(base);
    expect(v.ok).toBe(true);
    expect(v.errors).toHaveLength(0);
  });

  it('requires a url for web scripts', () => {
    const v = validateScript({ ...base, url: undefined });
    expect(v.ok).toBe(false);
    expect(v.errors.some(e => e.path === '$.url')).toBe(true);
  });

  it('rejects unknown action types and missing targets', () => {
    const v = validateScript({
      ...base,
      segments: [{ actions: [{ type: 'teleport' as never }, { type: 'click' }] }],
    });
    expect(v.ok).toBe(false);
    expect(v.errors.some(e => e.message.includes('unknown action type'))).toBe(true);
    expect(v.errors.some(e => e.message.includes('requires a target'))).toBe(true);
  });

  it('accepts semantic action targets without a surface map selector', () => {
    const v = validateScript({
      ...base,
      segments: [{ actions: [{ type: 'click', target: { role: 'button', name: 'Save' } }] }],
    });
    expect(v.ok).toBe(true);
  });

  it('rejects empty or invalid semantic targets before recording', () => {
    const v = validateScript({
      ...base,
      segments: [{ actions: [
        { type: 'click', target: {} },
        { type: 'click', target: { role: 'button', nth: -1 } },
      ] }],
    });
    expect(v.ok).toBe(false);
    expect(v.errors.some(e => e.message.includes('needs a semantic field'))).toBe(true);
    expect(v.errors.some(e => e.message.includes('non-negative integer'))).toBe(true);
  });

  it('rejects scripts with neither segments nor actions', () => {
    const v = validateScript({ platform: 'web', url: 'http://x' });
    expect(v.ok).toBe(false);
  });

  it('warns on long fixed waits (narration holds belong to the compositor)', () => {
    const v = validateScript({
      ...base,
      segments: [{ actions: [{ type: 'wait', duration: 12 }] }],
    });
    expect(v.ok).toBe(true);
    expect(v.warnings.some(w => w.message.includes('composite time'))).toBe(true);
  });

  it('accepts a bounded point-beat-activate click and rejects misplaced beats', () => {
    const valid = validateScript({
      ...base,
      segments: [{ actions: [{ type: 'click', target: 'Worked for 16s', attentionDuration: 0.5 }] }],
    });
    expect(valid.ok).toBe(true);

    const invalid = validateScript({
      ...base,
      segments: [{ actions: [{ type: 'wait', duration: 0.5, attentionDuration: 0.5 }] }],
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.some(e => e.path.includes('attentionDuration'))).toBe(true);
  });

  it('rejects invalid segment timing', () => {
    const v = validateScript({
      ...base,
      segments: [{ timing: 'after' as never, actions: [] }],
    });
    expect(v.ok).toBe(false);
    expect(v.errors.some(e => e.path.includes('timing'))).toBe(true);
  });
});

describe('normalizeScript', () => {
  it('applies viewport defaults', () => {
    const n = normalizeScript(base);
    expect(n.windowWidth).toBe(1440);
    expect(n.windowHeight).toBe(900);
  });
});

describe('hard-fail defaults', () => {
  it('actions are NOT optional unless flagged', () => {
    expect(actionIsOptional({ type: 'click', target: '#a' })).toBe(false);
    expect(actionIsOptional({ type: 'click', target: '#a', optional: true })).toBe(true);
  });
});

describe('recordingFingerprint', () => {
  it('is insensitive to narration text (narration tweaks reuse the recording)', () => {
    const a = normalizeScript(base);
    const b = normalizeScript({
      ...base,
      segments: [{ narration: 'Completely different words', actions: base.segments![0].actions }],
    });
    expect(hashObject(recordingFingerprint(a))).toBe(hashObject(recordingFingerprint(b)));
  });

  it('changes when interactions change', () => {
    const a = normalizeScript(base);
    const b = normalizeScript({
      ...base,
      segments: [{ narration: 'Hello', actions: [{ type: 'click', target: '[data-surface="tasks"]' }] }],
    });
    expect(hashObject(recordingFingerprint(a))).not.toBe(hashObject(recordingFingerprint(b)));
  });

  it('changes when the target query changes', () => {
    const a = normalizeScript(base);
    const b = normalizeScript({ ...base, target: { query: { demo: '1' } } });
    expect(hashObject(recordingFingerprint(a))).not.toBe(hashObject(recordingFingerprint(b)));
  });
});
