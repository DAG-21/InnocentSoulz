import { useEffect } from 'react';
import { AppState } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useApp } from '../../lib/app-context';
import { configureForegroundNotifications, listenForNotificationTaps, registerForPush } from '../../lib/push';

/**
 * Mounted only for a signed-in helper who has a profile, so this is where push is set up: register
 * the token (again on every return to the foreground, so granting permission in Settings is picked
 * up) and open the blip a tapped notification is about.
 */
function PushSetup() {
  const { session, client } = useApp();
  const router = useRouter();
  const helperId = session?.user.id;

  useEffect(() => {
    configureForegroundNotifications();
  }, []);

  useEffect(() => {
    if (!helperId) return;
    void registerForPush(helperId, client);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void registerForPush(helperId, client);
    });
    return () => sub.remove();
  }, [helperId, client]);

  useEffect(() => listenForNotificationTaps((blipId) => router.navigate(`/blip/${blipId}` as never)), [router]);

  return null;
}

export default function HelperLayout() {
  return (
    <>
      <PushSetup />
      <Stack screenOptions={{ headerShown: true, headerTitleAlign: 'center' }}>
        <Stack.Screen name="inbox" options={{ title: 'Alerts' }} />
        <Stack.Screen name="profile" options={{ title: 'My profile' }} />
      </Stack>
    </>
  );
}
