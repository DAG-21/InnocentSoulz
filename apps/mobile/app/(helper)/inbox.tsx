import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, FlatList, Linking, Pressable, RefreshControl, Text, View } from 'react-native';
import { Link, useFocusEffect, useRouter } from 'expo-router';
import { useApp } from '../../lib/app-context';
import { fetchInbox, formatDistance, NEED_LABELS, timeSince, type InboxBlip } from '../../lib/blips';
import { listenForNotifications, registerForPush, usePushStatus } from '../../lib/push';
import { Button, colors, FieldError, styles } from '../../components/ui';

function PushBanner() {
  const status = usePushStatus();
  const { client, session } = useApp();
  if (status === 'denied') {
    return (
      <View testID="push-denied-banner" accessibilityRole="alert" style={banner}>
        <Text style={bannerTitle}>Notifications are turned off</Text>
        <Text style={bannerText}>
          Without notifications you will NOT be alerted when an animal needs help near you. Turn them on in your
          phone settings.
        </Text>
        <Button title="Open settings" onPress={() => void Linking.openSettings()} />
      </View>
    );
  }
  if (status === 'error' && session) {
    return (
      <View testID="push-error-banner" accessibilityRole="alert" style={banner}>
        <Text style={bannerTitle}>Alerts are not set up yet</Text>
        <Text style={bannerText}>We could not register this phone for alerts. You may not be notified until it works.</Text>
        <Button title="Try again" onPress={() => void registerForPush(session.user.id, client)} />
      </View>
    );
  }
  return null;
}

const banner = { backgroundColor: '#fde8e6', borderColor: colors.error, borderWidth: 1, borderRadius: 8, padding: 12, marginBottom: 12 } as const;
const bannerTitle = { color: colors.error, fontWeight: '700', fontSize: 16, marginBottom: 4 } as const;
const bannerText = { color: colors.text, fontSize: 14, marginBottom: 10 } as const;

function BlipRow({ blip, onPress }: { blip: InboxBlip; onPress: () => void }) {
  const animal = blip.animalType.charAt(0).toUpperCase() + blip.animalType.slice(1);
  const need = NEED_LABELS[blip.need] ?? blip.need;
  const reports = `${blip.reportCount} report${blip.reportCount === 1 ? '' : 's'}`;
  const meta = [formatDistance(blip.distanceM), timeSince(blip.createdAt)].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${animal}, ${need}. ${meta}. ${blip.status}. ${reports}.`}
      onPress={onPress}
      style={{ backgroundColor: '#fff', borderRadius: 8, borderWidth: 1, borderColor: colors.border, padding: 14, marginBottom: 10, minHeight: 48 }}
    >
      <Text style={{ fontSize: 17, fontWeight: '700', color: colors.text }}>
        {animal} · {need}
      </Text>
      <Text style={{ fontSize: 14, color: colors.muted, marginTop: 2 }}>{meta}</Text>
      <Text style={{ fontSize: 14, color: colors.text, marginTop: 2 }}>
        {blip.status === 'responding' ? 'Responding' : 'Open'} · {reports}
      </Text>
    </Pressable>
  );
}

export default function Inbox() {
  const { client } = useApp();
  const router = useRouter();
  const [blips, setBlips] = useState<InboxBlip[] | undefined>();
  const [error, setError] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const next = await fetchInbox(client);
      if (mine !== seq.current) return;
      setBlips(next);
      setError(undefined);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(e instanceof Error ? e.message : 'Could not load alerts.');
    }
  }, [client]);

  // On open, and whenever this screen is shown again (e.g. after marking a blip attended).
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void load();
    });
    const off = listenForNotifications(() => void load());
    return () => {
      sub.remove();
      off();
    };
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  return (
    <View style={styles.screen}>
      <FlatList
        testID="inbox-list"
        contentContainerStyle={styles.content}
        data={blips ?? []}
        keyExtractor={(b) => b.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
        ListHeaderComponent={
          <>
            <PushBanner />
            <FieldError message={error} />
            {error ? <Button title="Try again" variant="secondary" onPress={() => void load()} /> : null}
          </>
        }
        renderItem={({ item }) => <BlipRow blip={item} onPress={() => router.push(`/blip/${item.id}` as never)} />}
        ListEmptyComponent={
          blips === undefined && !error ? (
            <Text style={styles.lead}>Loading alerts...</Text>
          ) : blips && !error ? (
            <View testID="inbox-empty">
              <Text accessibilityRole="header" style={styles.title}>
                No animals need help nearby
              </Text>
              <Text style={styles.lead}>New alerts within your alert radius will appear here. Pull down to refresh.</Text>
            </View>
          ) : undefined
        }
        ListFooterComponent={
          <Link href="/profile" style={{ color: colors.primary, fontSize: 16, padding: 8 }}>
            View my profile
          </Link>
        }
      />
    </View>
  );
}
