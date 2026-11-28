import { describe, expect, it } from 'vitest';
import { fitWithin, MAX_EDGE_PX, JPEG_QUALITY } from './image';

describe('fitWithin', () => {
  it('keeps small images unchanged', () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });
  it('scales a landscape image so the longest edge is 1600', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
  });
  it('scales a portrait image so the longest edge is 1600', () => {
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 });
  });
  it('never returns a zero dimension', () => {
    expect(fitWithin(16000, 1)).toEqual({ width: 1600, height: 1 });
  });
  it('exposes the compression constants', () => {
    expect(MAX_EDGE_PX).toBe(1600);
    expect(JPEG_QUALITY).toBeCloseTo(0.8);
  });
});
