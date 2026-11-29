import { signOutWithPushCleanup } from '../../lib/push';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { Button, FieldError, styles } from '../../components/ui';
import { EMPTY_DETAILS, HelperDetailsFields, type HelperDetails } from '../../components/HelperDetailsFields';
import { useApp } from '../../lib/app-context';
import { createHelperRow } from '../../lib/helpers';
import { completeProfileSchema, fieldErrors } from '../../lib/validation';

// Shown to a signed-in account that has no helpers row yet (a signup that failed half way, or an
// email confirmed later). The helper screens are not reachable until the row exists.
export default function CompleteProfile() {
  const { client, session, refreshProfile } = useApp();
  const [details, setDetails] = useState<HelperDetails>(EMPTY_DETAILS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setFailure(undefined);
    const userId = session?.user.id;
    if (!userId) return;
    const parsed = completeProfileSchema.safeParse({ ...details, location: details.location ?? undefined });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await createHelperRow(client, userId, parsed.data);
      await refreshProfile(); // the root layout then opens the inbox
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Could not save your profile. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>
          Complete your profile
        </Text>
        <Text style={styles.lead}>Your account is ready. Tell us about yourself to start getting alerts.</Text>
        <HelperDetailsFields value={details} onChange={(p) => setDetails((d) => ({ ...d, ...p }))} errors={errors} />
        <FieldError message={failure} />
        <Button title="Save and continue" onPress={submit} busy={busy} />
        <View style={{ height: 16 }} />
        <Button title="Sign out" variant="secondary" onPress={() => void signOutWithPushCleanup(client)} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
