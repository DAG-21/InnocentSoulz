import * as Location from 'expo-location';
import type { LatLng } from './geo';

/** Ask for foreground permission and read the current position once. Throws a user-readable Error. */
export async function captureCurrentLocation(): Promise<LatLng> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') {
    throw new Error('Location permission was denied. Allow location access in your phone settings and try again.');
  }
  try {
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch {
    throw new Error('Could not read your location. Check that location services are on and try again.');
  }
}
