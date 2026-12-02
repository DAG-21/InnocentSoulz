import { describe, expect, it } from 'vitest';
import {
  LOCATE_FAILED_MESSAGE,
  PERMISSION_DENIED_MESSAGE,
  accuracyDiameterPx,
  locateErrorMessage,
  locateZoom,
  metersPerPixel,
} from './locate';

describe('locateErrorMessage', () => {
  it('explains denied permission', () => {
    expect(locateErrorMessage(1)).toBe(PERMISSION_DENIED_MESSAGE);
  });
  it('uses a retry message for unavailable, timeout and unknown codes', () => {
    for (const code of [2, 3, 0, 99]) expect(locateErrorMessage(code)).toBe(LOCATE_FAILED_MESSAGE);
  });
});

describe('locateZoom', () => {
  it('is at least 15 and keeps a closer zoom', () => {
    expect(locateZoom(11)).toBe(15);
    expect(locateZoom(17)).toBe(17);
    expect(locateZoom(Number.NaN)).toBe(15);
  });
});

describe('accuracy circle', () => {
  it('halves metres per pixel for each zoom level', () => {
    expect(metersPerPixel(0, 10)).toBeCloseTo(metersPerPixel(0, 11) * 2, 6);
  });
  it('scales with accuracy and is 0 for bad input', () => {
    const a = accuracyDiameterPx(50, 19, 16);
    expect(a).toBeGreaterThan(0);
    expect(Math.abs(accuracyDiameterPx(100, 19, 16) - a * 2)).toBeLessThanOrEqual(1);
    expect(accuracyDiameterPx(0, 19, 16)).toBe(0);
    expect(accuracyDiameterPx(Number.NaN, 19, 16)).toBe(0);
  });
  it('caps huge circles', () => {
    expect(accuracyDiameterPx(1e7, 19, 18)).toBe(2000);
  });
});
