import { describe, expect, it } from 'vitest';
import {
  cursorStepCount,
  defaultScrollDuration,
  fluidCursorEase,
  planScrollSteps,
  smoothScrollEase,
} from '../../src/drivers/web.js';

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

  it('plans multi-step eased scroll deltas that sum exactly without 1-frame teleports', () => {
    const samples = Array.from({ length: 21 }, (_, i) => smoothScrollEase(i / 20));
    expect(samples[0]).toBe(0);
    expect(samples[10]).toBeCloseTo(0.5, 5);
    expect(samples.at(-1)).toBe(1);
    expect(samples.every((v, i) => i === 0 || v >= samples[i - 1])).toBe(true);

    expect(defaultScrollDuration(0)).toBe(0);
    expect(defaultScrollDuration(620)).toBeGreaterThan(0.6);
    expect(defaultScrollDuration(620)).toBeLessThan(1.0);

    const down = planScrollSteps(620);
    expect(down.steps.length).toBeGreaterThanOrEqual(20);
    expect(down.steps.reduce((s, x) => s + x.delta, 0)).toBe(620);
    expect(Math.max(...down.steps.map(x => x.delta))).toBeLessThan(620 * 0.15);

    const up = planScrollSteps(-420, 0.6);
    expect(up.steps.length).toBeGreaterThanOrEqual(20);
    expect(up.steps.reduce((s, x) => s + x.delta, 0)).toBe(-420);
    expect(up.steps.every(x => x.delta <= 0)).toBe(true);

    expect(planScrollSteps(0).steps).toEqual([]);
  });
});
