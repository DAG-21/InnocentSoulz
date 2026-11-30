export interface LatLng {
  lat: number;
  lng: number;
}

// Fallback map centre when the user's location is unavailable.
export const MUMBAI: LatLng = { lng: 72.8777, lat: 19.076 };

// Free, keyless vector tiles. The public openstreetmap.org tile server is NOT for production use.
export const DEFAULT_MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

export const resolveMapStyleUrl = (value: string | undefined): string => value?.trim() || DEFAULT_MAP_STYLE_URL;

export interface PublicBlipRow {
  id: string;
  lat: number;
  lng: number;
  animal_type: string;
  need: string;
  description: string | null;
  status: string;
  created_at: string;
  photo_paths: string[] | null;
  report_count: number | null;
  urgent: boolean | null;
  animal_count: number | null;
  condition: string[] | null;
  landmark: string | null;
}

export interface MapBlip {
  id: string;
  lat: number;
  lng: number;
  animalType: string;
  need: string;
  description: string;
  status: string;
  createdAt: string;
  photoPaths: string[];
  reportCount: number;
  urgent: boolean;
  animalCount: number;
  condition: string[];
  landmark: string;
}

export const toBlip = (r: PublicBlipRow): MapBlip => ({
  id: r.id,
  lat: r.lat,
  lng: r.lng,
  animalType: r.animal_type,
  need: r.need,
  description: r.description ?? '',
  status: r.status,
  createdAt: r.created_at,
  photoPaths: r.photo_paths ?? [],
  reportCount: r.report_count ?? 1,
  urgent: r.urgent ?? false,
  animalCount: r.animal_count ?? 1,
  condition: r.condition ?? [],
  landmark: r.landmark ?? '',
});

export const photoPublicUrl = (supabaseUrl: string, path: string): string =>
  `${supabaseUrl}/storage/v1/object/public/blip-photos/${path.split('/').map(encodeURIComponent).join('/')}`;

export const formatDistanceKm = (meters: number): string =>
  `${(Number.isFinite(meters) && meters > 0 ? meters / 1000 : 0).toFixed(1)} km`;

export const directionsUrl = (lat: number, lng: number): string =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

export const telUrl = (phone: string): string => `tel:${phone.replace(/[^\d+]/g, '')}`;

export function timeSince(iso: string, now: Date = new Date()): string {
  const seconds = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 1000));
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return plural(Math.floor(seconds / 60), 'minute');
  if (seconds < 86_400) return plural(Math.floor(seconds / 3600), 'hour');
  return plural(Math.floor(seconds / 86_400), 'day');
}
