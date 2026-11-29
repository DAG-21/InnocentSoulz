import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Link } from 'expo-router';
import { HELPER_TYPES, type HelperType } from 'shared';
import { HELPER_TYPE_LABELS } from '../../lib/labels';
import { Button, Field, FieldError, ServicesInput, colors, styles, type TextInputRef } from '../../components/ui';
import { LocationCapture } from '../../components/LocationCapture';
import { useApp } from '../../lib/app-context';
import type { LatLng } from '../../lib/geo';
import { signUpHelper } from '../../lib/helpers';
import { fieldErrors, signupSchema } from '../../lib/validation';

export default function Signup() {
  const { client, runSignup } = useApp();
  const [type, setType] = useState<HelperType | undefined>();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [services, setServices] = useState<string[]>([]);
  const [hours, setHours] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [location, setLocation] = useState<LatLng | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const refs = { phone: useRef<TextInputRef>(null), hours: useRef<TextInputRef>(null), email: useRef<TextInputRef>(null), password: useRef<TextInputRef>(null) };

  const submit = async () => {
    setFailure(undefined);
    const parsed = signupSchema.safeParse({
      type,
      name,
      phone,
      services,
      hours,
      email,
      password,
      location: location ?? undefined,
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

        <View style={styles.field} accessibilityRole="radiogroup">
          <Text style={styles.label}>I am a</Text>
          <View style={[styles.row, { flexWrap: 'wrap' }]}>
            {HELPER_TYPES.map((t) => {
              const selected = type === t;
              return (
                <Pressable
                  key={t}
                  accessibilityRole="radio"
                  accessibilityLabel={HELPER_TYPE_LABELS[t]}
                  accessibilityState={{ checked: selected }}
                  onPress={() => setType(t)}
                  style={[
                    styles.chip,
                    { borderWidth: 1, borderColor: selected ? colors.primary : 'transparent' },
                    selected && { backgroundColor: colors.primary },
                  ]}
                >
                  <Text style={[styles.chipText, selected && { color: colors.onPrimary }]}>{HELPER_TYPE_LABELS[t]}</Text>
                </Pressable>
              );
            })}
          </View>
          <FieldError message={errors.type} />
        </View>

        <Field
          label="Name"
          value={name}
          onChangeText={setName}
          error={errors.name}
          autoComplete="name"
          textContentType="name"
          returnKeyType="next"
          onSubmitEditing={() => refs.phone.current?.focus()}
        />
        <Field
          ref={refs.phone}
          label="Phone"
          value={phone}
          onChangeText={setPhone}
          error={errors.phone}
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
        />
        <ServicesInput value={services} onChange={setServices} />
        <Field
          ref={refs.hours}
          label="Hours"
          hint="For example: Mon-Sat 9am-6pm, or 24 hours."
          value={hours}
          onChangeText={setHours}
          error={errors.hours}
          returnKeyType="next"
          onSubmitEditing={() => refs.email.current?.focus()}
        />
        <Field
          ref={refs.email}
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
          onSubmitEditing={() => refs.password.current?.focus()}
        />
        <Field
          ref={refs.password}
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

        <LocationCapture value={location} onChange={setLocation} error={errors.location} />

        <FieldError message={failure} />
        <Button title="Create account" onPress={submit} busy={busy} />
        <Link href="/login" style={{ marginTop: 16, textAlign: 'center', color: colors.primary, fontSize: 16, padding: 8 }}>
          Already have an account? Sign in
        </Link>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
