export interface LatLng {
  lat: number;
  lng: number;
}

/** EWKT accepted by PostgREST/PostGIS for a geography(Point, 4326) column. Note: longitude first. */
export function toEwkt({ lat, lng }: LatLng): string {
  return `SRID=4326;POINT(${lng} ${lat})`;
}

/**
 * PostgREST returns a geography column as hex EWKB (e.g. 0101000020E6100000...). Decode a
 * 2D point from it. Also accepts a GeoJSON Point in case the API is configured to return that.
 */
export function parseGeographyPoint(value: unknown): LatLng | null {
  if (value == null) return null;
  if (typeof value === 'object') {
    const g = value as { type?: string; coordinates?: number[] };
    if (g.type === 'Point' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
      return { lng: g.coordinates[0], lat: g.coordinates[1] };
    }
    return null;
  }
  if (typeof value !== 'string' || !/^[0-9a-fA-F]+$/.test(value) || value.length % 2 !== 0) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  if (bytes.length < 21) return null;
  const view = new DataView(bytes.buffer);
  const little = bytes[0] === 1;
  const type = view.getUint32(1, little);
  const hasSrid = (type & 0x20000000) !== 0;
  if ((type & 0xff) !== 1) return null; // not a Point
  const offset = hasSrid ? 9 : 5;
  if (bytes.length < offset + 16) return null;
  return { lng: view.getFloat64(offset, little), lat: view.getFloat64(offset + 8, little) };
}

/** "3 km" / "500 m" from a metres setting; a neutral phrase when the setting could not be read. */
export function formatRadius(meters: number | null | undefined): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters <= 0) return 'the alert radius';
  if (meters >= 1000) {
    const km = meters / 1000;
    return `${Number.isInteger(km) ? km : km.toFixed(1)} km`;
  }
  return `${Math.round(meters)} m`;
}
