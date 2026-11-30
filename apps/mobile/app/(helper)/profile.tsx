import { signOutWithPushCleanup } from '../../lib/push';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Switch, Text, View } from 'react-native';
import { Button, Field, FieldError, ServicesInput, colors, styles } from '../../components/ui';
import { LocationCapture } from '../../components/LocationCapture';
import { useApp } from '../../lib/app-context';
import type { LatLng } from '../../lib/geo';
import { fetchMyHelper, updateMyHelper, type HelperProfile } from '../../lib/helpers';
import { HELPER_TYPE_LABELS } from '../../lib/labels';
import { isLiveSharing, startLiveSharing, stopLiveSharing } from '../../lib/location';
import { fieldErrors, profileFieldsSchema } from '../../lib/validation';

export default function Profile() {
  const { client, session } = useApp();
  const userId = session?.user.id;
  const [profile, setProfile] = useState<HelperProfile | null>();
  const [loadError, setLoadError] = useState<string>();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [services, setServices] = useState<string[]>([]);
  const [hours, setHours] = useState('');
  const [location, setLocation] = useState<LatLng | null>(null);
  const [recaptured, setRecaptured] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  // Off at every app launch (never persisted); reflects the running session if we come back to this tab.
  const [sharing, setSharing] = useState(isLiveSharing());
  const [shareNote, setShareNote] = useState<string>();

  // Each toggle gets a number; a start or stop that finishes after a newer toggle must not touch the switch.
  const toggleSeq = useRef(0);

  const toggleSharing = async (on: boolean) => {
    const seq = ++toggleSeq.current;
    const stale = () => seq !== toggleSeq.current;
    setShareNote(undefined);
    if (!on) {
      setSharing(false);
      await stopLiveSharing(client);
      return;
    }
    try {
      const r = await startLiveSharing(client);
      if (stale()) return;
      if (r.ok) setSharing(true);
      else if (r.reason === 'cancelled') setSharing(false);
      else {
        setSharing(false);
        setShareNote(
          r.reason === 'permission_denied'
            ? 'Location permission is needed to share your live location. Allow location for this app in your phone settings, then try again.'
            : 'Only helper accounts can share a live location.',
        );
      }
    } catch (e) {
      if (stale()) return;
      setSharing(false);
      setShareNote(e instanceof Error ? e.message : 'Could not share your location.');
    }
  };

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchMyHelper(client, userId)
      .then((p) => {
        if (!active) return;
        setProfile(p);
        if (p) {
          setName(p.name);
          setPhone(p.phone);
          setServices(p.services);
          setHours(p.hours);
          setLocation(p.location);
        }
      })
      .catch((e) => active && setLoadError(e instanceof Error ? e.message : 'Could not load your profile.'));
    return () => {
      active = false;
    };
  }, [client, userId]);

  const save = async () => {
    setSaved(false);
    setFailure(undefined);
    const parsed = profileFieldsSchema.safeParse({ name, phone, services, hours });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    if (!userId) return;
    setBusy(true);
    try {
      await updateMyHelper(client, userId, parsed.data, recaptured && location ? location : undefined);
      setRecaptured(false);
      setSaved(true);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Could not save your changes.');
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <View style={[styles.screen, styles.content]}>
        <FieldError message={loadError} />
      </View>
    );
  }
  if (profile === undefined) {
    return (
      <View style={[styles.screen, { justifyContent: 'center' }]}>
        <ActivityIndicator accessibilityLabel="Loading" color={colors.primary} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {profile ? (
          <Text style={styles.lead}>Signed in as a {HELPER_TYPE_LABELS[profile.type]}.</Text>
        ) : (
          <FieldError message="No helper profile was found for this account." />
        )}
        <Field label="Name" value={name} onChangeText={setName} error={errors.name} autoComplete="name" />
        <Field
          label="Phone"
          value={phone}
          onChangeText={setPhone}
          error={errors.phone}
          keyboardType="phone-pad"
          autoComplete="tel"
        />
        <ServicesInput value={services} onChange={setServices} />
        <Field label="Hours" value={hours} onChangeText={setHours} error={errors.hours} />
        <LocationCapture
          value={location}
          onChange={(next) => {
            setLocation(next);
            setRecaptured(true);
            setSaved(false);
          }}
        />
        <View style={{ marginBottom: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text, flex: 1, marginRight: 12 }}>Share my live location</Text>
            <Switch
              accessibilityLabel="Share my live location"
              value={sharing}
              onValueChange={(v) => void toggleSharing(v)}
            />
          </View>
          <Text style={{ fontSize: 14, color: colors.text, marginTop: 4 }}>
            Shows an anonymous volunteer pin on the public map while this app is open. Off every time you start the app. It does not
            change which alerts you get.
          </Text>
          {shareNote ? <FieldError message={shareNote} /> : null}
        </View>
        <FieldError message={failure} />
        {saved ? (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.ok, marginBottom: 8, fontSize: 15 }}>
            Profile saved
          </Text>
        ) : null}
        <Button title="Save changes" onPress={save} busy={busy} />
        <View style={{ height: 16 }} />
        <Button title="Sign out" variant="secondary" onPress={() => void signOutWithPushCleanup(client)} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
