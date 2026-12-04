import { describe, expect, it } from 'vitest';
import {
  normalizeTarget,
  rankTargetCandidates,
  targetDescription,
} from '../../src/targets.js';

describe('semantic capture targets', () => {
  it('normalizes the token-light string shorthand', () => {
    expect(normalizeTarget('  Hide sidebar  ')).toEqual({ name: 'Hide sidebar' });
    expect(targetDescription('Hide sidebar')).toBe('"Hide sidebar"');
  });

  it('keeps only supported target fields', () => {
    expect(normalizeTarget({
      role: 'button',
      name: 'Save',
      nth: 1,
      ignored: 'nope',
    })).toEqual({ role: 'button', name: 'Save', nth: 1 });
  });

  it('ranks exact accessible names above partial text', () => {
    const ranked = rankTargetCandidates([
      { domIndex: 0, tag: 'button', role: 'button', name: 'Save draft', text: 'Save draft' },
      { domIndex: 1, tag: 'button', role: 'button', name: 'Save', text: 'Save' },
      { domIndex: 2, tag: 'a', role: 'link', name: 'Save', text: 'Save' },
    ], { role: 'button', name: 'Save' });

    expect(ranked[0]).toMatchObject({ domIndex: 1, role: 'button', name: 'Save' });
    expect(ranked.some(candidate => candidate.role === 'link')).toBe(false);
  });

  it('strongly prefers a stable surface escape hatch when supplied', () => {
    const ranked = rankTargetCandidates([
      { domIndex: 0, tag: 'div', role: '', name: '', text: '', surface: 'workspace.chat-scroll' },
      { domIndex: 1, tag: 'div', role: '', name: '', text: 'chat', surface: 'workspace.other' },
    ], { surface: 'workspace.chat-scroll' });

    expect(ranked[0].surface).toBe('workspace.chat-scroll');
  });
});
