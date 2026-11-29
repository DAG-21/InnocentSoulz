import type { SupabaseClient } from '@supabase/supabase-js';

// Everything the helper app reads or does with blips goes through this module (screens and the
// DB-backed test share it). Contact numbers and token hashes never reach the client: the inbox RPC
// and the public_blips view do not return them.

export interface InboxBlip {
  id: string;
  lat: number;
  lng: number;
  animalType: string;
  need: string;
  description: string | null;
  status: 'open' | 'responding' | 'attended';
  createdAt: string;
  photoPaths: string[];
  reportCount: number;
  /** Metres from the helper's base location; only the inbox RPC provides it. */
  distanceM: number | null;
}

function toBlip(row: Record<string, any>): InboxBlip {
  return {
    id: row.id,
    lat: Number(row.lat),
    lng: Number(row.lng),
    animalType: row.animal_type,
    need: row.need,
    description: row.description ?? null,
    status: row.status,
    createdAt: row.created_at,
    photoPaths: row.photo_paths ?? [],
    reportCount: row.report_count ?? 1,
    distanceM: row.distance_m == null ? null : Number(row.distance_m),
  };
}

/** Open/responding blips inside settings.alert_radius_m of the caller's base location. */
export async function fetchInbox(client: SupabaseClient): Promise<InboxBlip[]> {
  const { data, error } = await client.rpc('blips_in_my_area');
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map(toBlip);
}

/** One blip by id via the public view, or null when it is gone or already attended. */
export async function fetchBlip(client: SupabaseClient, id: string): Promise<InboxBlip | null> {
  const { data, error } = await client.from('public_blips').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toBlip(data) : null;
}

export async function claimBlip(client: SupabaseClient, id: string): Promise<void> {
  const { error } = await client.rpc('claim_blip', { p_blip_id: id });
  if (error) throw new Error(error.message);
}

export async function markAttended(client: SupabaseClient, id: string, note?: string): Promise<void> {
  const trimmed = note?.trim();
  const { error } = await client.rpc('mark_attended', { p_blip_id: id, p_note: trimmed ? trimmed : null });
  if (error) throw new Error(error.message);
}

/** Stores the token for the calling helper (moves it if another helper had it). Idempotent. */
export async function registerPushToken(client: SupabaseClient, token: string): Promise<void> {
  const { error } = await client.rpc('register_push_token', { p_token: token });
  if (error) throw new Error(error.message);
}

/** Removes the calling helper's own row for this token (sign-out). */
export async function unregisterPushToken(client: SupabaseClient, token: string): Promise<void> {
  const { error } = await client.rpc('unregister_push_token', { p_token: token });
  if (error) throw new Error(error.message);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

export const photoPublicUrl = (supabaseUrl: string, path: string): string =>
  `${supabaseUrl}/storage/v1/object/public/blip-photos/${path.split('/').map(encodeURIComponent).join('/')}`;

export function mapsUrl(lat: number, lng: number, platform: string): string {
  return platform === 'ios'
    ? `https://maps.apple.com/?daddr=${lat},${lng}`
    : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

export function formatDistance(meters: number | null): string {
  if (meters == null || !Number.isFinite(meters)) return '';
  return meters < 1000 ? `${Math.max(10, Math.round(meters / 10) * 10)} m away` : `${(meters / 1000).toFixed(1)} km away`;
}

export function timeSince(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

/** The blip id carried by a push payload, or null for anything malformed. */
export function blipIdFromPushData(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const id = (data as { blipId?: unknown }).blipId;
  return isUuid(id) ? id : null;
}

export const NEED_LABELS: Record<string, string> = {
  injured: 'Injured',
  sick: 'Sick',
  trapped: 'Trapped',
  abandoned: 'Abandoned',
  other: 'Needs help',
};
