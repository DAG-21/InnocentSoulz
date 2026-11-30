// Pure helpers for admin place management (kinds, form validation, the approximate-pin note).

export const PLACE_TYPES = ['hospital', 'clinic', 'ngo', 'adoption', 'ambulance', 'doctor', 'volunteer'] as const;
export type PlaceType = (typeof PLACE_TYPES)[number];

export const PLACE_TYPE_LABELS: Record<PlaceType, string> = {
  hospital: 'Animal hospital',
  clinic: 'Animal clinic',
  ngo: 'Animal NGO',
  adoption: 'Adoption centre',
  ambulance: 'Animal ambulance',
  doctor: 'Veterinary doctor',
  volunteer: 'Volunteer',
};

export const placeTypeLabel = (t: string): string => PLACE_TYPE_LABELS[t as PlaceType] ?? t;

/** Added to the address of places whose pin was only matched to a neighbourhood. */
export const APPROXIMATE_NOTE = '(map pin is approximate)';
export const isApproximate = (address: string | null | undefined): boolean =>
  !!address && address.trimEnd().endsWith(APPROXIMATE_NOTE);

const NUMBER = /^-?\d{1,3}(\.\d{1,12})?$/;

/** Accepts "19.0760, 72.8777" (what Google Maps copies), with a comma, semicolon or whitespace between the numbers. */
export function parseCoords(input: string): { lat: number; lng: number } | null {
  const parts = input.trim().split(/\s*[,;]\s*|\s+/);
  if (parts.length !== 2 || !parts.every((p) => NUMBER.test(p))) return null;
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

export interface PlaceInput {
  type: string;
  name: string;
  phone: string;
  address: string;
  coords: string;
}
export interface PlaceErrors {
  type?: string;
  name?: string;
  phone?: string;
  address?: string;
  coords?: string;
}
export type PlaceResult =
  | { ok: true; value: { type: PlaceType; name: string; phone: string; address: string; lat: number; lng: number } }
  | { ok: false; errors: PlaceErrors };

export function validatePlace(input: PlaceInput): PlaceResult {
  const errors: PlaceErrors = {};
  const name = input.name.trim();
  const phone = input.phone.trim();
  const address = input.address.trim();
  if (!(PLACE_TYPES as readonly string[]).includes(input.type)) errors.type = 'Choose what kind of place this is.';
  if (name === '') errors.name = 'Enter the name.';
  else if (name.length > 200) errors.name = 'The name is too long (200 characters at most).';
  if (phone.length > 30) errors.phone = 'The phone number is too long (30 characters at most).';
  if (address.length > 500) errors.address = 'The address is too long (500 characters at most).';
  const coords = parseCoords(input.coords);
  if (!coords) errors.coords = 'Enter the coordinates as "latitude, longitude", for example 19.0760, 72.8777.';
  if (Object.keys(errors).length > 0 || !coords) return { ok: false, errors };
  return { ok: true, value: { type: input.type as PlaceType, name, phone, address, ...coords } };
}

export const formatCoordsInput = (lat: number, lng: number): string => `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
