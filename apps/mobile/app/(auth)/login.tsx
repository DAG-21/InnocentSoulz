import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import { Link } from 'expo-router';
import { Button, Field, FieldError, colors, styles } from '../../components/ui';
import { useApp } from '../../lib/app-context';
import { signInHelper } from '../../lib/helpers';

// Minimal sign-in so a helper who signed out (or reinstalled) can get back to their alerts.
export default function Login() {
  const { client } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setFailure(undefined);
    if (!email.trim() || !password) {
      setFailure('Enter your email and password.');
      return;
    }
    setBusy(true);
    try {
      await signInHelper(client, email, password);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Sign in failed.');
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>
          Sign in
        </Text>
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
          returnKeyType="next"
        />
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="done"
          onSubmitEditing={submit}
        />
        <FieldError message={failure} />
        <Button title="Sign in" onPress={submit} busy={busy} />
        <Link href="/signup" style={{ marginTop: 16, textAlign: 'center', color: colors.primary, fontSize: 16, padding: 8 }}>
          New here? Create an account
        </Link>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
