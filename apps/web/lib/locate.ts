/** Pure helpers for the "Show my location" button. The user's position never leaves the browser. */

export const LOCATE_ZOOM = 15;
export const LOCATE_OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 };

export const PERMISSION_DENIED_MESSAGE =
  'Location permission is off. Enable it in your browser settings to find yourself on the map.';
export const LOCATE_FAILED_MESSAGE = 'Could not get your location. Try again.';

/** GeolocationPositionError.code (1 denied, 2 unavailable, 3 timeout) to a short, user-facing message. */
export function locateErrorMessage(code: number): string {
  return code === 1 ? PERMISSION_DENIED_MESSAGE : LOCATE_FAILED_MESSAGE;
}

/** Zoom to use when centring on the user: close in, but never zoom out from where they already are. */
export function locateZoom(current: number): number {
  return Math.max(LOCATE_ZOOM, Number.isFinite(current) ? current : 0);
}

/** Ground metres per CSS pixel at a latitude and (MapLibre, 512 px tile) zoom. */
export function metersPerPixel(lat: number, zoom: number): number {
  return (78271.517 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

/** Diameter in CSS pixels of the accuracy circle; 0 when the input is unusable. */
export function accuracyDiameterPx(accuracyM: number, lat: number, zoom: number): number {
  if (!Number.isFinite(accuracyM) || accuracyM <= 0) return 0;
  const mpp = metersPerPixel(lat, zoom);
  if (!(mpp > 0)) return 0;
  return Math.min(2000, Math.round((2 * accuracyM) / mpp));
}
