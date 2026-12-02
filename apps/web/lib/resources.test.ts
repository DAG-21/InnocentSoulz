import { describe, expect, it } from 'vitest';
import { fetchLiveHelpers, fetchResources, matchesCategory, searchResources, type MapResource, type QueryClient } from './resources';

const clientReturning = (data: unknown, error: unknown = null): QueryClient => ({
  from: () => ({ select: () => Promise.resolve({ data, error }) }),
});

describe('fetchResources', () => {
  it('drops rows with null coordinates and maps known and unknown types', async () => {
    const out = await fetchResources(
      clientReturning([
        { id: '1', type: 'hospital', name: 'H', phone: '+1', address: 'A', lat: 1, lng: 2 },
        { id: '2', type: 'clinic', name: 'C', phone: null, address: null, lat: 3, lng: 4 },
        { id: '3', type: 'ngo', name: 'N', phone: null, address: null, lat: null, lng: 4 },
        { id: '4', type: 'ambulance', name: 'Amb', phone: null, address: null, lat: 5, lng: null },
        { id: '5', type: 'weird', name: 'W', phone: null, address: null, lat: 6, lng: 7 },
      ]),
    );
    expect(out.map((r) => [r.id, r.type])).toEqual([
      ['1', 'hospital'],
      ['2', 'clinic'],
      ['5', 'other'],
    ]);
    expect(out[0]).toEqual({ id: '1', type: 'hospital', name: 'H', phone: '+1', address: 'A', lat: 1, lng: 2 });
    expect(out[1].phone).toBeUndefined();
    expect(out[1].address).toBeUndefined();
  });
  it('throws on a query error so callers can keep stale data', async () => {
    await expect(fetchResources(clientReturning(null, new Error('boom')))).rejects.toThrow();
  });
});

describe('fetchLiveHelpers', () => {
  it('returns only type, coordinates and updatedAt (no identifier)', async () => {
    const out = await fetchLiveHelpers(
      clientReturning([
        { type: 'ngo', lat: 1, lng: 2, updated_at: '2026-01-01T00:00:00Z', id: 'leak', name: 'leak' },
        { type: 'clinic', lat: null, lng: 2, updated_at: '2026-01-01T00:00:00Z' },
      ]),
    );
    expect(out).toEqual([{ type: 'ngo', lat: 1, lng: 2, updatedAt: '2026-01-01T00:00:00Z' }]);
    expect(Object.keys(out[0]).sort()).toEqual(['lat', 'lng', 'type', 'updatedAt']);
  });
});

const place = (id: string, type: MapResource['type'], name: string, address?: string): MapResource => ({
  id,
  type,
  name,
  ...(address ? { address } : {}),
  lat: 19,
  lng: 72,
});

describe('searchResources', () => {
  const list = [
    place('1', 'clinic', 'Posh Vets', 'Bandra West'),
    place('2', 'ngo', 'Gamdevi Animal Shelter', 'Gamdevi'),
    place('3', 'hospital', 'Tata Trust Small Animal Hospital', 'Mahalaxmi'),
    place('4', 'adoption', 'Paws Home'),
  ];
  it('returns nothing for a blank query', () => {
    expect(searchResources(list, '   ')).toEqual([]);
  });
  it('matches the name, case-insensitively', () => {
    expect(searchResources(list, 'POSH').map((r) => r.id)).toEqual(['1']);
  });
  it('matches the address and requires every word', () => {
    expect(searchResources(list, 'bandra posh').map((r) => r.id)).toEqual(['1']);
    expect(searchResources(list, 'bandra tata')).toEqual([]);
  });
  it('matches the kind of place (vet finds clinics and hospitals)', () => {
    expect(searchResources(list, 'vet').map((r) => r.id).sort()).toEqual(['1', '3']);
  });
  it('ranks name matches above address or kind matches and honours the limit', () => {
    expect(searchResources(list, 'shelter').map((r) => r.id)).toEqual(['2', '4']);
    expect(searchResources(list, 'animal', 1)).toHaveLength(1);
  });
});

describe('matchesCategory', () => {
  it('all matches everything, a kind matches only itself', () => {
    expect(matchesCategory('clinic', 'all')).toBe(true);
    expect(matchesCategory('clinic', 'clinic')).toBe(true);
    expect(matchesCategory('clinic', 'ngo')).toBe(false);
    expect(matchesCategory('other', 'hospital')).toBe(false);
  });
});
