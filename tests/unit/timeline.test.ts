import { describe, it, expect } from 'vitest';
import { buildTimeline, rawToComposed, remapTimingsToComposed, type SegmentBoundary } from '../../src/timeline.js';
import { buildFfconcatManifest } from '../../src/drivers/web.js';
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

  it('remaps click and pointer timings across preHold and postHold without desync', () => {
    const tl = buildTimeline(
      [
        { segmentIndex: 0, videoStart: 0, videoEnd: 1.5 },
        { segmentIndex: 1, videoStart: 1.5, videoEnd: 5.0 },
      ],
      null,
      { introPad: 1.0, outroPad: 1.0 },
    );
    const remapped = remapTimingsToComposed(tl, [
      { actionIndex: 2, segmentIndex: 1, actionType: 'click', startTime: 1.6, endTime: 2.8, pointerStartTime: 1.85, pointerArriveTime: 2.1, triggerTime: 2.6 },
    ]);
    expect(remapped[0]).toMatchObject({
      startTime: 2.6,
      pointerStartTime: 2.85,
      pointerArriveTime: 3.1,
      triggerTime: 3.6,
      endTime: 3.8,
    });
  });

  it('builds ffconcat manifests with zero cumulative clock drift across irregular intervals', () => {
    const frames = [
      { file: '/tmp/f0.jpg', t: 0.045 },
      { file: '/tmp/f1.jpg', t: 0.060 }, // 15ms interval (< 1/30s)
      { file: '/tmp/f2.jpg', t: 0.082 }, // 22ms interval
      { file: '/tmp/f3.jpg', t: 0.145 }, // 63ms interval
      { file: '/tmp/f4.jpg', t: 1.250 },
    ];
    const { content, totalDuration } = buildFfconcatManifest(frames, 2.5);
    expect(totalDuration).toBeCloseTo(2.5, 4);
    const durations = [...content.matchAll(/^duration ([0-9.]+)$/gm)].map(m => Number(m[1]));
    const sum = durations.reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(2.5, 4);
    // Frame 4 starts at its exact captured timestamp (1.250s), not drifted forward
    const beforeLast = durations.slice(0, durations.length - 1).reduce((a, b) => a + b, 0);
    expect(beforeLast).toBeCloseTo(1.25, 4);
  });
});
