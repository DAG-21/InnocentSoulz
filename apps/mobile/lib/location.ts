import * as Location from 'expo-location';
import type { LatLng } from './geo';

export type LocationErrorKind = 'denied' | 'blocked' | 'services-off' | 'timeout' | 'unavailable';

export class LocationError extends Error {
  constructor(
    public kind: LocationErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'LocationError';
  }
}

export const LOCATION_TIMEOUT_MS = 15_000;

/**
 * Ask for foreground permission and read the current position once. Throws a LocationError whose
 * `kind` tells the UI what to offer: denied (ask again), blocked (open settings), services-off,
 * timeout / unavailable (retry).
 */
export async function captureCurrentLocation(timeoutMs = LOCATION_TIMEOUT_MS): Promise<LatLng> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') {
    if (perm.canAskAgain === false) {
      throw new LocationError(
        'blocked',
        'Location access is blocked for this app. Open settings, allow location, then come back and try again.',
      );
    }
    throw new LocationError(
      'denied',
      'Location permission was denied. Tap "Use my current location" again and choose Allow.',
    );
  }
  if (!(await Location.hasServicesEnabledAsync())) {
    throw new LocationError('services-off', 'Location services are turned off on your phone. Turn them on and try again.');
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new LocationError('timeout', 'Finding your location is taking too long. Move somewhere with a clearer sky and try again.')),
      timeoutMs,
    );
  });
  try {
    const pos = await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), timeout]);
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch (e) {
    if (e instanceof LocationError) throw e;
    throw new LocationError('unavailable', 'Could not read your location. Check that location services are on and try again.');
  } finally {
    clearTimeout(timer);
  }
}
