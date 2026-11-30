import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAP_STYLE_URL,
  MUMBAI,
  directionsUrl,
  formatDistanceKm,
  photoPublicUrl,
  resolveMapStyleUrl,
  telUrl,
  timeSince,
  toBlip,
} from './map';

describe('formatDistanceKm', () => {
  it('formats metres as km with one decimal', () => {
    expect(formatDistanceKm(2400)).toBe('2.4 km');
    expect(formatDistanceKm(0)).toBe('0.0 km');
    expect(formatDistanceKm(12_345)).toBe('12.3 km');
  });
  it('uses 0 for unusable input', () => {
    expect(formatDistanceKm(Number.NaN)).toBe('0.0 km');
    expect(formatDistanceKm(-5)).toBe('0.0 km');
  });
});

describe('links', () => {
  it('builds a google maps directions link', () => {
    expect(directionsUrl(19.076, 72.8777)).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=19.076,72.8777',
    );
  });
  it('builds a tel link without spaces or punctuation', () => {
    expect(telUrl('+91 98765-43210')).toBe('tel:+919876543210');
  });
});

describe('timeSince', () => {
  const now = new Date('2026-01-01T12:00:00Z');
  it('describes elapsed time', () => {
    expect(timeSince('2026-01-01T11:59:40Z', now)).toBe('just now');
    expect(timeSince('2026-01-01T11:55:00Z', now)).toBe('5 minutes ago');
    expect(timeSince('2026-01-01T11:59:00Z', now)).toBe('1 minute ago');
    expect(timeSince('2026-01-01T10:00:00Z', now)).toBe('2 hours ago');
    expect(timeSince('2025-12-30T12:00:00Z', now)).toBe('2 days ago');
  });
  it('never goes negative', () => {
    expect(timeSince('2026-01-01T12:05:00Z', now)).toBe('just now');
  });
});

describe('toBlip', () => {
  it('maps a public_blips row, tolerating nulls', () => {
    const blip = toBlip({
      id: 'x',
      lat: 1,
      lng: 2,
      animal_type: 'dog',
      need: 'injured',
      description: null,
      status: 'open',
      created_at: '2026-01-01T00:00:00Z',
      photo_paths: null,
      report_count: null,
      urgent: null,
      animal_count: null,
      condition: null,
      landmark: null,
    });
    expect(blip).toEqual({
      id: 'x',
      lat: 1,
      lng: 2,
      animalType: 'dog',
      need: 'injured',
      description: '',
      status: 'open',
      createdAt: '2026-01-01T00:00:00Z',
      photoPaths: [],
      reportCount: 1,
      urgent: false,
      animalCount: 1,
      condition: [],
      landmark: '',
    });
  });
  it('maps the richer report fields and the lost need', () => {
    const blip = toBlip({
      id: 'y',
      lat: 1,
      lng: 2,
      animal_type: 'cat',
      need: 'lost',
      description: 'd',
      status: 'open',
      created_at: '2026-01-01T00:00:00Z',
      photo_paths: ['a'],
      report_count: 2,
      urgent: true,
      animal_count: 3,
      condition: ['conscious', 'can_move'],
      landmark: 'Temple gate',
    });
    expect(blip).toMatchObject({
      need: 'lost',
      urgent: true,
      animalCount: 3,
      condition: ['conscious', 'can_move'],
      landmark: 'Temple gate',
    });
  });
});

describe('config helpers', () => {
  it('builds public photo urls in the blip-photos bucket', () => {
    expect(photoPublicUrl('http://h:1', 'a/b.jpg')).toBe('http://h:1/storage/v1/object/public/blip-photos/a/b.jpg');
  });
  it('defaults the style url to OpenFreeMap and ignores blank values', () => {
    expect(resolveMapStyleUrl(undefined)).toBe(DEFAULT_MAP_STYLE_URL);
    expect(resolveMapStyleUrl('  ')).toBe(DEFAULT_MAP_STYLE_URL);
    expect(resolveMapStyleUrl('https://x/style.json')).toBe('https://x/style.json');
    expect(DEFAULT_MAP_STYLE_URL).toBe('https://tiles.openfreemap.org/styles/liberty');
  });
  it('has Mumbai as the fallback', () => {
    expect(MUMBAI).toEqual({ lng: 72.8777, lat: 19.076 });
  });
});

describe('photoPublicUrl encoding', () => {
  it('encodes each path segment', () => {
    expect(photoPublicUrl('http://h', 'e2e/a b/c#d.png')).toBe(
      'http://h/storage/v1/object/public/blip-photos/e2e/a%20b/c%23d.png',
    );
  });
});
