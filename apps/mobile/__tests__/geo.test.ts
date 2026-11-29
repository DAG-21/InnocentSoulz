import { formatRadius, parseGeographyPoint, toEwkt } from '../lib/geo';
import { encodeEwkb } from './fakeClient';

describe('geo helpers', () => {
  it('writes EWKT longitude first', () => {
    expect(toEwkt({ lat: 12.5, lng: 77.25 })).toBe('SRID=4326;POINT(77.25 12.5)');
  });

  it('decodes the hex EWKB PostgREST returns', () => {
    expect(parseGeographyPoint(encodeEwkb(-33.8688, 151.2093))).toEqual({ lat: -33.8688, lng: 151.2093 });
    // Real value from the local stack for POINT(77.594566 12.971599)
    expect(parseGeographyPoint('0101000020E610000000000000000008400000000000000440')).toEqual({ lat: 2.5, lng: 3 });
  });

  it('decodes GeoJSON and tolerates null or junk', () => {
    expect(parseGeographyPoint({ type: 'Point', coordinates: [2, 1] })).toEqual({ lat: 1, lng: 2 });
    expect(parseGeographyPoint(null)).toBeNull();
    expect(parseGeographyPoint('nope')).toBeNull();
  });

  it('formats the radius setting with a safe fallback', () => {
    expect(formatRadius(3000)).toBe('3 km');
    expect(formatRadius(2500)).toBe('2.5 km');
    expect(formatRadius(800)).toBe('800 m');
    expect(formatRadius(null)).toBe('the alert radius');
  });
});
