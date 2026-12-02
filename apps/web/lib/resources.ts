export type ResourceType = 'hospital' | 'clinic' | 'ngo' | 'adoption' | 'ambulance' | 'other';

export interface MapResource {
  id: string;
  type: ResourceType;
  name: string;
  phone?: string;
  address?: string;
  lat: number;
  lng: number;
}

/** A volunteer sharing live location. Deliberately has no id or name: the public view does not carry them. */
export interface LiveHelper {
  type: string;
  lat: number;
  lng: number;
  updatedAt: string;
}

/** The slice of the Supabase client these fetchers need (keeps them unit-testable). */
export interface QueryClient {
  from(table: string): {
    select(columns: string): PromiseLike<{ data: unknown; error: unknown }>;
  };
}

const KNOWN: readonly ResourceType[] = ['hospital', 'clinic', 'ngo', 'adoption', 'ambulance'];
const toType = (t: unknown): ResourceType => (KNOWN as readonly unknown[]).includes(t) ? (t as ResourceType) : 'other';
const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

interface ResourceRow {
  id: string;
  type: string;
  name: string;
  phone: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
}

export async function fetchResources(client: QueryClient): Promise<MapResource[]> {
  const { data, error } = await client.from('public_resources').select('id, type, name, phone, address, lat, lng');
  if (error || !Array.isArray(data)) throw error ?? new Error('no data');
  const out: MapResource[] = [];
  for (const r of data as ResourceRow[]) {
    if (!isNum(r.lat) || !isNum(r.lng)) continue;
    out.push({
      id: r.id,
      type: toType(r.type),
      name: r.name,
      ...(r.phone ? { phone: r.phone } : {}),
      ...(r.address ? { address: r.address } : {}),
      lat: r.lat,
      lng: r.lng,
    });
  }
  return out;
}

interface LiveRow {
  type: string;
  lat: number | null;
  lng: number | null;
  updated_at: string;
}

export async function fetchLiveHelpers(client: QueryClient): Promise<LiveHelper[]> {
  const { data, error } = await client.from('public_live_helpers').select('type, lat, lng, updated_at');
  if (error || !Array.isArray(data)) throw error ?? new Error('no data');
  const out: LiveHelper[] = [];
  for (const r of data as LiveRow[]) {
    if (!isNum(r.lat) || !isNum(r.lng)) continue;
    out.push({ type: r.type, lat: r.lat, lng: r.lng, updatedAt: r.updated_at });
  }
  return out;
}

/** Pills under the search bar. 'all' shows every place; the rest show one kind of place. */
export type PlaceCategory = 'all' | 'hospital' | 'clinic' | 'ngo' | 'adoption' | 'ambulance';

export const CATEGORIES: { key: PlaceCategory; label: string; empty: string }[] = [
  { key: 'all', label: 'All', empty: '' },
  { key: 'hospital', label: 'Animal hospitals', empty: 'No animal hospitals on the map yet.' },
  { key: 'clinic', label: 'Animal clinics', empty: 'No animal clinics on the map yet.' },
  { key: 'ngo', label: 'Animal NGOs', empty: 'No animal NGOs on the map yet.' },
  { key: 'adoption', label: 'Adoption centres', empty: 'No adoption centres on the map yet.' },
  { key: 'ambulance', label: 'Ambulances', empty: 'No animal ambulances on the map yet.' },
];

export const matchesCategory = (type: ResourceType, category: PlaceCategory): boolean =>
  category === 'all' || type === category;

const TYPE_WORDS: Record<ResourceType, string> = {
  hospital: 'animal hospital vet veterinary',
  clinic: 'animal clinic vet veterinary doctor',
  ngo: 'animal ngo rescue shelter welfare',
  adoption: 'adoption centre center shelter rehoming',
  ambulance: 'animal ambulance rescue',
  other: 'animal help',
};

/** Case-insensitive search over name, address and kind. Every word typed must match; name matches rank first. */
export function searchResources(list: MapResource[], query: string, limit = 6): MapResource[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const scored: { r: MapResource; score: number }[] = [];
  for (const r of list) {
    const name = r.name.toLowerCase();
    const rest = `${(r.address ?? '').toLowerCase()} ${TYPE_WORDS[r.type]}`;
    if (!words.every((w) => name.includes(w) || rest.includes(w))) continue;
    scored.push({ r, score: words.every((w) => name.includes(w)) ? 0 : 1 });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.r.name.localeCompare(b.r.name))
    .slice(0, limit)
    .map((x) => x.r);
}
