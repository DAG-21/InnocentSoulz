import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Linking, Platform, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useApp } from '../../lib/app-context';
import {
  claimBlip,
  CONDITION_LABELS,
  fetchBlip,
  getBlipContact,
  yesNoUnknown,
  isUuid,
  mapsUrl,
  markAttended,
  NEED_LABELS,
  photoPublicUrl,
  telUrl,
  timeSince,
  type BlipContact,
  type InboxBlip,
} from '../../lib/blips';
import { Button, Field, FieldError, colors, styles } from '../../components/ui';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';

export default function BlipDetail() {
  const { client } = useApp();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [blip, setBlip] = useState<InboxBlip | null | undefined>(); // null: gone or already attended
  // Reporter contact: only ever non-null after this helper has claimed the blip (the DB enforces it).
  const [contact, setContact] = useState<BlipContact | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [pending, setPending] = useState<'claim' | 'attend' | null>(null);
  const [note, setNote] = useState('');
  const inFlight = useRef(false); // blocks a second tap before the disabled state renders

  const load = useCallback(async () => {
    try {
      const next = isUuid(id) ? await fetchBlip(client, id) : null;
      setBlip(next);
      setLoadError(undefined);
      if (next) {
        try {
          setContact(await getBlipContact(client, id));
        } catch {
          setContact(null); // the details are a bonus; the blip itself still shows
        }
      } else {
        setContact(null);
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load this alert.');
    }
  }, [client, id]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (kind: 'claim' | 'attend', action: () => Promise<void>, after: () => Promise<void> | void) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(kind);
    setActionError(undefined);
    try {
      await action();
      await after();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'That did not work. Please try again.');
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  };

  const onClaim = () => void run('claim', () => claimBlip(client, id), load);
  const onAttended = () =>
    void run('attend', () => markAttended(client, id, note), () => {
      if (router.canGoBack()) router.back();
      else router.replace('/inbox');
    });

  const openMaps = async () => {
    if (!blip) return;
    try {
      await Linking.openURL(mapsUrl(blip.lat, blip.lng, Platform.OS));
    } catch {
      setActionError('Could not open a maps app.');
    }
  };

  if (blip === undefined) {
    return (
      <View style={[styles.screen, styles.content]}>
        <FieldError message={loadError} />
        {loadError ? <Button title="Try again" onPress={() => void load()} /> : <Text style={styles.lead}>Loading...</Text>}
      </View>
    );
  }
  if (blip === null) {
    return (
      <View style={[styles.screen, styles.content]}>
        <Text accessibilityRole="header" style={styles.title}>
          This alert is no longer open
        </Text>
        <Text style={styles.lead}>It has been attended, or it was removed.</Text>
        <Button title="Back to alerts" onPress={() => router.replace('/inbox')} />
      </View>
    );
  }

  const callPhone = async (phone: string) => {
    try {
      await Linking.openURL(telUrl(phone));
    } catch {
      setActionError('Could not start the call.');
    }
  };

  const animal = blip.animalType.charAt(0).toUpperCase() + blip.animalType.slice(1);
  const busy = pending !== null;
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>
        {animal} · {NEED_LABELS[blip.need] ?? blip.need}
      </Text>
      <Text style={styles.lead}>
        Reported {timeSince(blip.createdAt)} · {blip.reportCount} report{blip.reportCount === 1 ? '' : 's'}
      </Text>
      <Text testID="blip-status" style={{ fontSize: 16, fontWeight: '600', color: colors.text, marginBottom: 12 }}>
        Status: {blip.status === 'responding' ? 'Responding' : blip.status === 'attended' ? 'Attended' : 'Open'}
      </Text>
      {blip.urgent ? (
        <Text style={{ fontSize: 16, fontWeight: '700', color: colors.error ?? '#b42318', marginBottom: 8 }}>Urgent</Text>
      ) : null}
      <Text style={{ fontSize: 16, color: colors.text, marginBottom: 8 }}>
        {blip.animalCount} animal{blip.animalCount === 1 ? '' : 's'}
        {blip.condition.length ? ` - ${blip.condition.map((c) => CONDITION_LABELS[c] ?? c).join(', ')}` : ''}
      </Text>
      {blip.landmark ? <Text style={{ fontSize: 16, color: colors.text, marginBottom: 8 }}>Landmark: {blip.landmark}</Text> : null}
      {contact ? (
        <View testID="reporter-contact" style={{ marginBottom: 12 }}>
          <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>Reporter</Text>
          {contact.name ? <Text style={{ fontSize: 16, color: colors.text }}>{contact.name}</Text> : null}
          {contact.phone && /\d/.test(contact.phone) ? (
            <Text
              accessibilityRole="link"
              accessibilityLabel={`Call ${contact.phone}`}
              style={{ fontSize: 16, color: colors.primary, textDecorationLine: 'underline', paddingVertical: 8 }}
              onPress={() => void callPhone(contact.phone!)}
            >
              {contact.phone}
            </Text>
          ) : null}
          {!contact.name && !(contact.phone && /\d/.test(contact.phone)) ? (
            <Text style={{ fontSize: 16, color: colors.text }}>The reporter did not leave contact details.</Text>
          ) : null}
          <Text style={{ fontSize: 16, color: colors.text }}>Still there: {yesNoUnknown(contact.stillThere)}</Text>
          <Text style={{ fontSize: 16, color: colors.text }}>Can stay until help comes: {yesNoUnknown(contact.canStay)}</Text>
        </View>
      ) : null}
      {blip.description ? <Text style={{ fontSize: 16, color: colors.text, marginBottom: 12 }}>{blip.description}</Text> : null}

      {blip.photoPaths.map((path) => (
        <Image
          key={path}
          accessibilityLabel={`Photo of the ${blip.animalType}`}
          source={{ uri: photoPublicUrl(SUPABASE_URL, path) }}
          style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: 8, marginBottom: 12, backgroundColor: colors.chip }}
          resizeMode="cover"
        />
      ))}

      <Button title="Open in Maps" variant="secondary" onPress={openMaps} />
      <View style={{ height: 16 }} />
      <FieldError message={actionError} />

      <Button title="I'm on it" busy={pending === 'claim'} onPress={onClaim} disabled={busy} />
      <View style={{ height: 24 }} />
      <Field label="Note (optional)" hint="What you found or did." value={note} onChangeText={setNote} multiline />
      <Button title="Attended" busy={pending === 'attend'} onPress={onAttended} disabled={busy} />
    </ScrollView>
  );
}
