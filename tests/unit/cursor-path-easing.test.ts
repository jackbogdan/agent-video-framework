import { describe, expect, it } from 'vitest';
import { cursorStepCount, fluidCursorEase } from '../../src/drivers/web.js';

describe('showcase cursor motion', () => {
  it('uses a monotonic critically-damped response with exact endpoints', () => {
    const samples = Array.from({ length: 21 }, (_, index) => fluidCursorEase(index / 20));
    expect(samples[0]).toBe(0);
    expect(samples.at(-1)).toBe(1);
    expect(samples.every((value, index) => index === 0 || value >= samples[index - 1])).toBe(true);
    expect(fluidCursorEase(0.5)).toBeGreaterThan(0.75);
  });

  it('dispatches real pointer positions at 60Hz', () => {
    expect(cursorStepCount(0.65)).toBe(39);
    expect(cursorStepCount(1.5)).toBe(90);
    expect(cursorStepCount(0)).toBe(1);
  });
});
