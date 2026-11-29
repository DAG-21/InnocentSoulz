import { useState, type ComponentRef, type Ref } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';

export type TextInputRef = ComponentRef<typeof TextInput>;

export const colors = {
  bg: '#fbf8f3',
  text: '#1f2933',
  muted: '#52606d',
  border: '#9aa5b1',
  primary: '#8a3b12',
  onPrimary: '#ffffff',
  error: '#b42318',
  ok: '#1a6b3a',
  chip: '#efe4d6',
};

export function Field({
  label,
  error,
  hint,
  ...input
}: { label: string; error?: string; hint?: string; ref?: Ref<TextInputRef> } & TextInputProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label} nativeID={`label-${label}`}>
        {label}
      </Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={hint}
        placeholderTextColor={colors.muted}
        style={[styles.input, error ? styles.inputError : null]}
        {...input}
      />
      <FieldError message={error} />
    </View>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
      {message}
    </Text>
  );
}

export function Button({
  title,
  onPress,
  busy,
  disabled,
  variant = 'primary',
}: {
  title: string;
  onPress: () => void;
  busy?: boolean;
  /** Disabled without a spinner (for example while a sibling button is working). */
  disabled?: boolean;
  variant?: 'primary' | 'secondary';
}) {
  const primary = variant === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!(busy || disabled), busy: !!busy }}
      disabled={busy || disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary ? styles.buttonPrimary : styles.buttonSecondary,
        pressed && { opacity: 0.8 },
        (busy || disabled) && { opacity: 0.6 },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={primary ? colors.onPrimary : colors.primary} />
      ) : (
        <Text style={[styles.buttonText, { color: primary ? colors.onPrimary : colors.primary }]}>{title}</Text>
      )}
    </Pressable>
  );
}

/** Free-text list: type a service, press Add (or the keyboard's return key) to make a chip. */
export function ServicesInput({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const text = draft.trim();
    if (text && !value.some((v) => v.toLowerCase() === text.toLowerCase())) onChange([...value, text]);
    setDraft('');
  };
  return (
    <View style={styles.field}>
      <Text style={styles.label}>Services offered</Text>
      <Text style={styles.hint}>For example: first aid, vaccination, ambulance, boarding.</Text>
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Add a service"
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={add}
          returnKeyType="done"
          blurOnSubmit={false}
          placeholder="Type a service"
          placeholderTextColor={colors.muted}
          style={[styles.input, { flex: 1 }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add service"
          onPress={add}
          style={[styles.button, styles.buttonSecondary, { marginLeft: 8, minWidth: 72 }]}
        >
          <Text style={[styles.buttonText, { color: colors.primary }]}>Add</Text>
        </Pressable>
      </View>
      <View style={[styles.row, { flexWrap: 'wrap', marginTop: 8 }]}>
        {value.map((service) => (
          <Pressable
            key={service}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${service}`}
            onPress={() => onChange(value.filter((v) => v !== service))}
            style={styles.chip}
          >
            <Text style={styles.chipText}>{service}</Text>
            <Text style={styles.chipX}> ×</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 48 },
  title: { fontSize: 24, fontWeight: '700', color: colors.text, marginBottom: 4 },
  lead: { fontSize: 15, color: colors.muted, marginBottom: 16 },
  field: { marginBottom: 14 },
  label: { fontSize: 15, fontWeight: '600', color: colors.text, marginBottom: 4 },
  hint: { fontSize: 13, color: colors.muted, marginBottom: 6 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 16,
    color: colors.text,
    backgroundColor: '#fff',
  },
  inputError: { borderColor: colors.error },
  error: { color: colors.error, fontSize: 13, marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center' },
  button: { minHeight: 48, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonPrimary: { backgroundColor: colors.primary },
  buttonSecondary: { borderWidth: 1, borderColor: colors.primary, backgroundColor: 'transparent' },
  buttonText: { fontSize: 16, fontWeight: '600' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 20,
    backgroundColor: colors.chip,
    marginRight: 8,
    marginBottom: 8,
  },
  chipText: { fontSize: 15, color: colors.text },
  chipX: { fontSize: 15, color: colors.muted },
});
