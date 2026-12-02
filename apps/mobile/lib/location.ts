import { AppState } from 'react-native';
import * as Location from 'expo-location';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendLivePosition, stopSharingPosition } from './blips';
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

export const LIVE_SHARE_INTERVAL_MS = 60_000;

export type LiveSharingResult = { ok: true } | { ok: false; reason: 'permission_denied' | 'not_helper' | 'cancelled' };

// Opt-in, foreground-only sharing. Nothing here is persisted: a fresh app launch is always off.
// Every start gets its own state object; a send only publishes while its state is still `live`.
type LiveState = {
  client: SupabaseClient;
  timer: ReturnType<typeof setInterval> | null;
  sub: { remove: () => void };
  /** share_live_location calls that have left the phone and not settled yet (never reject). */
  inflight: Set<Promise<void>>;
};
let live: LiveState | null = null;

export const isLiveSharing = (): boolean => live !== null;

async function resolveClient(client?: SupabaseClient): Promise<SupabaseClient> {
  return client ?? (await import('./supabase')).supabase;
}

/** Read a position and publish it, unless sharing was stopped (or restarted) while we waited. */
async function sendOnce(state: LiveState): Promise<void> {
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  if (live !== state) return;
  const rpc = sendLivePosition(state.client, pos.coords.latitude, pos.coords.longitude);
  // Remembered so a stop can wait for it: an RPC already sent would otherwise land after the stop's delete.
  const settled = rpc.then(
    () => {},
    () => {},
  );
  state.inflight.add(settled);
  void settled.then(() => state.inflight.delete(settled));
  await rpc;
}

/** Wait (best effort, capped) for publishes that were already on the wire when sharing stopped. */
export const STOP_WAIT_FOR_INFLIGHT_MS = 2000;
async function settleInflight(state: LiveState): Promise<void> {
  if (state.inflight.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, STOP_WAIT_FOR_INFLIGHT_MS);
  });
  try {
    await Promise.race([Promise.all(Array.from(state.inflight)), cap]);
  } finally {
    clearTimeout(timer);
  }
}

function startTimer(state: LiveState) {
  if (state.timer) return;
  state.timer = setInterval(() => {
    sendOnce(state).catch((e) => console.warn('live location update failed', e instanceof Error ? e.message : e));
  }, LIVE_SHARE_INTERVAL_MS);
}

function stopTimer(state: LiveState) {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}

function stopLocal(): LiveState | null {
  const state = live;
  live = null;
  if (state) {
    stopTimer(state);
    state.sub.remove();
  }
  return state;
}

/**
 * Ask for foreground permission, send the position now, then every 60 s while the app is active.
 * Pauses when the app backgrounds and resumes (with an immediate send) on foreground while still on.
 * Never affects alert targeting, which stays on the helper's base location.
 * `{ ok: false, reason: 'cancelled' }` means it was stopped while starting; treat as off.
 */
export async function startLiveSharing(client?: SupabaseClient): Promise<LiveSharingResult> {
  const c = await resolveClient(client);
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') return { ok: false, reason: 'permission_denied' };
  stopLocal();
  // Registered before the first await so a stop during the first send cancels it.
  const state: LiveState = { client: c, timer: null, sub: { remove: () => {} }, inflight: new Set() };
  live = state;
  state.sub = AppState.addEventListener('change', (next) => {
    if (live !== state) return;
    if (next === 'active') {
      sendOnce(state).catch(() => {});
      startTimer(state);
    } else {
      stopTimer(state);
    }
  });
  try {
    await sendOnce(state);
  } catch (e) {
    if (live === state) stopLocal();
    const msg = e instanceof Error ? e.message : '';
    if (/only helpers/i.test(msg)) return { ok: false, reason: 'not_helper' };
    throw e;
  }
  if (live !== state) return { ok: false, reason: 'cancelled' };
  if (AppState.currentState === 'active') startTimer(state);
  return { ok: true };
}

/** Drop the timer and listener without any network call (the session is already gone). */
export function haltLiveSharingLocally(): void {
  stopLocal();
}

/** Stop sharing: clear the timer and listener, then remove the row (best effort when offline). */
export async function stopLiveSharing(client?: SupabaseClient): Promise<void> {
  const state = stopLocal();
  if (!state && !client) return;
  try {
    if (state) await settleInflight(state);
    await stopSharingPosition(client ?? state!.client);
  } catch (e) {
    console.warn('stop sharing failed', e instanceof Error ? e.message : e);
  }
}
