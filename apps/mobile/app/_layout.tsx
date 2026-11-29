import { signOutWithPushCleanup } from '../lib/push';
import { ActivityIndicator, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AppProvider, useApp } from '../lib/app-context';
import { supabase } from '../lib/supabase';
import { Button, FieldError, colors, styles } from '../components/ui';

function Routes() {
  const { client, session, hasProfile, profileError, refreshProfile } = useApp();

  if (session && profileError) {
    return (
      <View style={[styles.screen, styles.content, { justifyContent: 'center' }]}>
        <FieldError message={profileError} />
        <Button title="Try again" onPress={refreshProfile} />
        <View style={{ height: 16 }} />
        <Button title="Sign out" variant="secondary" onPress={() => void signOutWithPushCleanup(client)} />
      </View>
    );
  }
  if (session === undefined || (session && hasProfile === undefined)) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator accessibilityLabel="Loading" color={colors.primary} />
      </View>
    );
  }
  // Routing depends only on whether a session exists and whether the helpers row exists. The
  // row's verification status is never read: verification is deferred in v1.
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Protected guard={!!session && !!hasProfile}>
        <Stack.Screen name="(helper)" />
        <Stack.Screen
          name="blip/[id]"
          options={{ headerShown: true, headerTitleAlign: 'center', title: 'Animal alert' }}
        />
      </Stack.Protected>
      <Stack.Protected guard={!!session && hasProfile === false}>
        <Stack.Screen name="(complete)" />
      </Stack.Protected>
      <Stack.Protected guard={!session}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <AppProvider client={supabase}>
      <StatusBar style="dark" />
      <Routes />
    </AppProvider>
  );
}
