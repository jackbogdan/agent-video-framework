import { describe, expect, it } from 'vitest';
import { computeFramedClip, validateShotMeasurements } from '../../src/screenshot.js';

describe('computeFramedClip', () => {
  it('adds proportional padding and clamps inside the viewport', () => {
    const clip = computeFramedClip(
      { x: 10, y: 10, width: 300, height: 200 },
      { width: 1440, height: 900 },
      { paddingRatio: 0.15, minWidth: 400, minHeight: 260 },
    );
    expect(clip.x).toBe(0);
    expect(clip.y).toBe(0);
    expect(clip.width).toBe(400);
    expect(clip.height).toBe(260);
  });

  it('centers clip around an interior element without overflowing viewport bounds', () => {
    const clip = computeFramedClip(
      { x: 500, y: 300, width: 400, height: 200 },
      { width: 1440, height: 900 },
      { paddingRatio: 0.1 },
    );
    expect(clip).toEqual({ x: 460, y: 280, width: 480, height: 240 });
  });
});

describe('validateShotMeasurements', () => {
  it('passes when all measurements meet default and custom gates', () => {
    const errors = validateShotMeasurements(
      {
        measured: { width: 480, height: 300 },
        clip: { width: 560, height: 360 },
        viewport: { width: 1440, height: 900 },
        fileBytes: 42_000,
      },
      { maxViewportWidthRatio: 0.8 },
    );
    expect(errors).toEqual([]);
  });

  it('flags full-viewport overlays and undersized files', () => {
    const errors = validateShotMeasurements(
      {
        measured: { width: 1400, height: 800 },
        clip: { width: 1440, height: 900 },
        viewport: { width: 1440, height: 900 },
        fileBytes: 512,
      },
      { maxViewportWidthRatio: 0.85 },
    );
    expect(errors.some(e => e.includes('fileBytes'))).toBe(true);
    expect(errors.some(e => e.includes('maxViewportWidthRatio'))).toBe(true);
  });
});
