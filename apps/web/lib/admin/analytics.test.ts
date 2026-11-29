import { describe, expect, it } from 'vitest';
import { WINDOW_DEFAULT, barHeights, formatMinutes, formatRate, niceMax, parseWindow } from './analytics';

describe('parseWindow', () => {
  it('accepts the three offered windows', () => {
    expect(parseWindow('7')).toBe(7);
    expect(parseWindow('30')).toBe(30);
    expect(parseWindow('90')).toBe(90);
  });
  it('falls back to the default for anything else', () => {
    for (const v of [undefined, '', '0', '-7', '366', '8', '7.5', '7abc', 'NaN', '1e1', ' 7', ['7', '30'], '999999999999']) {
      expect(parseWindow(v as string | string[] | undefined)).toBe(WINDOW_DEFAULT);
    }
  });
});

describe('niceMax', () => {
  it('never returns 0, so the axis has a range', () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(-3)).toBe(1);
    expect(niceMax(Number.NaN)).toBe(1);
  });
  it('rounds up to 1, 2, 5 times a power of ten', () => {
    expect(niceMax(1)).toBe(1);
    expect(niceMax(3)).toBe(5);
    expect(niceMax(6)).toBe(10);
    expect(niceMax(11)).toBe(20);
    expect(niceMax(1_234_567)).toBe(2_000_000);
  });
});

describe('barHeights', () => {
  it('is all zeros for zero values', () => {
    expect(barHeights([0, 0, 0], 100, 1)).toEqual([0, 0, 0]);
  });
  it('handles a single point', () => {
    expect(barHeights([4], 100, 5)).toEqual([80]);
  });
  it('keeps small non-zero values visible and never exceeds the plot height', () => {
    const h = barHeights([1, 1_000_000], 100, 1_000_000);
    expect(h[0]).toBeGreaterThanOrEqual(1);
    expect(h[1]).toBe(100);
  });
  it('treats NaN, infinite and negative values as zero', () => {
    expect(barHeights([Number.NaN, -3, Number.POSITIVE_INFINITY, 5], 100, 10)).toEqual([0, 0, 0, 50]);
  });
  it('is empty for no values', () => {
    expect(barHeights([], 100, 1)).toEqual([]);
  });
});

describe('formatters', () => {
  it('formats minutes', () => {
    expect(formatMinutes(null)).toBe('no data');
    expect(formatMinutes(Number.NaN)).toBe('no data');
    expect(formatMinutes(-5)).toBe('no data');
    expect(formatMinutes(Number.POSITIVE_INFINITY)).toBe('no data');
    expect(formatMinutes(0)).toBe('0 min');
    expect(formatMinutes(20)).toBe('20 min');
    expect(formatMinutes(150)).toBe('2 h 30 min');
    expect(formatMinutes(120)).toBe('2 h');
  });
  it('formats a rate as a percentage', () => {
    expect(formatRate(0)).toBe('0%');
    expect(formatRate(0.5)).toBe('50%');
    expect(formatRate(1 / 3)).toBe('33%');
  });
});
