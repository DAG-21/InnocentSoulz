import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import type { SupabaseClient } from '@supabase/supabase-js';
import { blipIdFromPushData, registerPushToken } from './blips';

export type PushStatus =
  | 'unknown' // not checked yet
  | 'registered'
  | 'denied' // the helper will NOT be alerted
  | 'unavailable' // simulator / no push support: nothing to do
  | 'error'; // token fetch or store failed (retried on the next foreground)

let status: PushStatus = 'unknown';
let lastStored: string | null = null;
const listeners = new Set<() => void>();

function setStatus(next: PushStatus) {
  if (status === next) return;
  status = next;
  listeners.forEach((l) => l());
}

export const getPushStatus = () => status;

export function usePushStatus(): PushStatus {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    () => status,
    () => status,
  );
}

/** For tests and sign-out. */
export function resetPushState() {
  lastStored = null;
  status = 'unknown';
  listeners.forEach((l) => l());
}

/** Show notifications that arrive while the app is open. */
export function configureForegroundNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

/**
 * Ask for notification permission, fetch the Expo push token and store it for this helper (once:
 * the RPC upserts on the token, and an unchanged token is not sent again). Never throws: failures
 * set the status instead. Call only after the helper is signed in and has a profile.
 */
export async function registerForPush(helperId: string, client?: SupabaseClient): Promise<void> {
  try {
    if (!Device.isDevice) {
      setStatus('unavailable');
      return;
    }
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Animal alerts',
        importance: Notifications.AndroidImportance.MAX,
      });
    }
    let perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted' && perm.canAskAgain !== false) {
      perm = await Notifications.requestPermissionsAsync();
    }
    if (perm.status !== 'granted') {
      setStatus('denied');
      return;
    }
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    const key = `${helperId}:${token}`;
    if (lastStored !== key) {
      const c = client ?? (await import('./supabase')).supabase;
      await registerPushToken(c, token);
      lastStored = key;
    }
    setStatus('registered');
  } catch (e) {
    console.warn('push registration failed', e instanceof Error ? e.message : e);
    setStatus('error');
  }
}

/**
 * Wire taps on notifications to `open(blipId)`: the tap that cold-started the app and taps while
 * running. Payloads without a valid blipId are ignored. Returns an unsubscribe function.
 */
export function listenForNotificationTaps(open: (blipId: string) => void): () => void {
  const handle = (response: Notifications.NotificationResponse | null | undefined) => {
    const id = blipIdFromPushData(response?.notification?.request?.content?.data);
    if (id) open(id);
  };
  const cold = Notifications.getLastNotificationResponse();
  if (cold) {
    handle(cold);
    Notifications.clearLastNotificationResponse();
  }
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    handle(r);
    Notifications.clearLastNotificationResponse();
  });
  return () => sub.remove();
}

/** Calls `onReceived` when a notification arrives while the app is open. Returns an unsubscribe function. */
export function listenForNotifications(onReceived: () => void): () => void {
  const sub = Notifications.addNotificationReceivedListener(() => onReceived());
  return () => sub.remove();
}
