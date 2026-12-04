import { describe, it, expect } from 'vitest';
import { buildTimeline, rawToComposed, type SegmentBoundary } from '../../src/timeline.js';
import type { NarrationManifest } from '../../src/tts.js';

const NO_PAD = { introPad: 0, outroPad: 0 };

function manifest(clips: Array<{ index: number; duration: number; timing?: 'during' | 'before' }>, segmentGap = 0): NarrationManifest {
  return {
    voiceId: 'v',
    modelId: 'm',
    segmentGap,
    clips: clips.map(c => ({
      index: c.index,
      text: c.duration > 0 ? `clip ${c.index}` : '',
      duration: c.duration,
      file: `seg_${c.index}.mp3`,
      timing: c.timing || 'during',
    })),
  };
}

describe('buildTimeline', () => {
  it('holds the last frame when narration outlasts a during segment', () => {
    const boundaries: SegmentBoundary[] = [{ segmentIndex: 0, videoStart: 0, videoEnd: 3 }];
    const tl = buildTimeline(boundaries, manifest([{ index: 0, duration: 8 }]), NO_PAD);
    expect(tl.segments[0].postHold).toBe(5);
    expect(tl.segments[0].preHold).toBe(0);
    expect(tl.totalDuration).toBe(8);
    expect(tl.audio[0].at).toBe(0);
  });

  it('adds no hold when actions outlast the during narration', () => {
    const tl = buildTimeline(
      [{ segmentIndex: 0, videoStart: 0, videoEnd: 10 }],
      manifest([{ index: 0, duration: 4 }]),
      NO_PAD,
    );
    expect(tl.segments[0].postHold).toBe(0);
    expect(tl.totalDuration).toBe(10);
  });

  it('freezes the first frame for before-timing narration', () => {
    const tl = buildTimeline(
      [{ segmentIndex: 0, videoStart: 2, videoEnd: 5 }],
      manifest([{ index: 0, duration: 6, timing: 'before' }]),
      NO_PAD,
    );
    expect(tl.segments[0].preHold).toBe(6);
    expect(tl.segments[0].postHold).toBe(0);
    expect(tl.totalDuration).toBe(9);
    expect(tl.audio[0].at).toBe(0);
  });

  it('stacks segments with gaps and computes audio placements on the composed timeline', () => {
    const tl = buildTimeline(
      [
        { segmentIndex: 0, videoStart: 0, videoEnd: 2 },
        { segmentIndex: 1, videoStart: 2, videoEnd: 5 },
      ],
      manifest([{ index: 0, duration: 4 }, { index: 1, duration: 3 }], 0.8),
      NO_PAD,
    );
    expect(tl.segments[0].duration).toBe(4);
    expect(tl.segments[1].preHold).toBe(0.8);
    expect(tl.segments[1].timelineStart).toBe(4);
    expect(tl.audio[1].at).toBe(4.8);
    expect(tl.totalDuration).toBe(4 + 0.8 + 3);
  });

  it('applies intro and outro pads as frame holds', () => {
    const tl = buildTimeline(
      [{ segmentIndex: 0, videoStart: 0, videoEnd: 2 }],
      null,
      { introPad: 1, outroPad: 1.5 },
    );
    expect(tl.segments[0].preHold).toBe(1);
    expect(tl.segments[0].postHold).toBe(1.5);
    expect(tl.totalDuration).toBe(4.5);
  });

  it('clamps zero-length segments to one frame so trim stays valid', () => {
    const tl = buildTimeline(
      [{ segmentIndex: 0, videoStart: 3, videoEnd: 3 }],
      manifest([{ index: 0, duration: 5, timing: 'before' }]),
      NO_PAD,
    );
    expect(tl.segments[0].srcEnd).toBeGreaterThan(tl.segments[0].srcStart);
    expect(tl.segments[0].preHold).toBe(5);
  });

  it('produces a plain pass-through timeline for silent videos', () => {
    const tl = buildTimeline(
      [
        { segmentIndex: 0, videoStart: 0, videoEnd: 2 },
        { segmentIndex: 1, videoStart: 2, videoEnd: 4 },
      ],
      null,
      NO_PAD,
    );
    expect(tl.audio).toHaveLength(0);
    expect(tl.totalDuration).toBe(4);
  });
});

describe('rawToComposed', () => {
  it('maps raw timestamps through holds onto the composed timeline', () => {
    const tl = buildTimeline(
      [
        { segmentIndex: 0, videoStart: 0, videoEnd: 2 },
        { segmentIndex: 1, videoStart: 2, videoEnd: 4 },
      ],
      manifest([{ index: 0, duration: 5 }, { index: 1, duration: 1 }]),
      NO_PAD,
    );
    expect(rawToComposed(tl, 1)).toBe(1);
    expect(rawToComposed(tl, 2)).toBe(2);
    expect(rawToComposed(tl, 3)).toBe(6);
  });
});
