import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import { Link } from 'expo-router';
import { Button, Field, FieldError, colors, styles } from '../../components/ui';
import { EMPTY_DETAILS, HelperDetailsFields, type HelperDetails } from '../../components/HelperDetailsFields';
import { useApp } from '../../lib/app-context';
import { signUpHelper } from '../../lib/helpers';
import { fieldErrors, signupSchema } from '../../lib/validation';

export default function Signup() {
  const { client, runSignup } = useApp();
  const [details, setDetails] = useState<HelperDetails>(EMPTY_DETAILS);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setFailure(undefined);
    const parsed = signupSchema.safeParse({
      ...details,
      location: details.location ?? undefined,
      email,
      password,
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await runSignup(() => signUpHelper(client, parsed.data));
      // The root layout now sees the session and opens the inbox.
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Sign up failed. Please try again.');
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>
          Create your helper account
        </Text>
        <Text style={styles.lead}>Get alerts about animals that need help near you.</Text>

        <HelperDetailsFields value={details} onChange={(p) => setDetails((d) => ({ ...d, ...p }))} errors={errors}>
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            error={errors.email}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="next"
          />
          <Field
            label="Password"
            hint="At least 8 characters."
            value={password}
            onChangeText={setPassword}
            error={errors.password}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
            textContentType="newPassword"
            returnKeyType="done"
          />
        </HelperDetailsFields>

        <FieldError message={failure} />
        <Button title="Create account" onPress={submit} busy={busy} />
        <Link href="/login" style={{ marginTop: 16, textAlign: 'center', color: colors.primary, fontSize: 16, padding: 8 }}>
          Already have an account? Sign in
        </Link>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
