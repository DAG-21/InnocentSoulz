export type ResourceType = 'hospital' | 'clinic' | 'ngo' | 'ambulance' | 'other';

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

const KNOWN: readonly ResourceType[] = ['hospital', 'clinic', 'ngo', 'ambulance'];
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
