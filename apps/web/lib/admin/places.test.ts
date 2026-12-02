import { describe, expect, it } from 'vitest';
import { isApproximate, parseCoords, placeTypeLabel, validatePlace } from './places';

describe('parseCoords', () => {
  it('reads what Google Maps copies', () => {
    expect(parseCoords('19.0760, 72.8777')).toEqual({ lat: 19.076, lng: 72.8777 });
    expect(parseCoords('  19.076 72.8777 ')).toEqual({ lat: 19.076, lng: 72.8777 });
    expect(parseCoords('-33.86;151.2')).toEqual({ lat: -33.86, lng: 151.2 });
  });
  it('rejects junk, a single number, extra numbers and out-of-range values', () => {
    for (const bad of ['', 'abc', '19.07', '1, 2, 3', '91, 0', '0, 181', '19.0760 N, 72.8777 E', '1e2, 3']) {
      expect(parseCoords(bad), bad).toBeNull();
    }
  });
});

describe('validatePlace', () => {
  const ok = { type: 'adoption', name: ' Paws Home ', phone: ' 022 123 ', address: 'Bandra', coords: '19.06, 72.83' };
  it('trims and returns typed values', () => {
    expect(validatePlace(ok)).toEqual({
      ok: true,
      value: { type: 'adoption', name: 'Paws Home', phone: '022 123', address: 'Bandra', lat: 19.06, lng: 72.83 },
    });
  });
  it('allows an empty phone and address', () => {
    expect(validatePlace({ ...ok, phone: '', address: '' }).ok).toBe(true);
  });
  it('reports each problem on its own field', () => {
    const r = validatePlace({ type: 'pet shop', name: '  ', phone: 'x'.repeat(31), address: 'y'.repeat(501), coords: 'nope' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['address', 'coords', 'name', 'phone', 'type']);
  });
});

describe('labels and the approximate note', () => {
  it('labels known kinds and passes unknown ones through', () => {
    expect(placeTypeLabel('adoption')).toBe('Adoption centre');
    expect(placeTypeLabel('weird')).toBe('weird');
  });
  it('detects the approximate-pin note at the end of an address', () => {
    expect(isApproximate('Parel, Mumbai (map pin is approximate)')).toBe(true);
    expect(isApproximate('Parel, Mumbai')).toBe(false);
    expect(isApproximate(null)).toBe(false);
  });
});
