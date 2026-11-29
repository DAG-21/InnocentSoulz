import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { HELPER_TYPES, type HelperType } from 'shared';
import type { LatLng } from '../lib/geo';
import { HELPER_TYPE_LABELS } from '../lib/labels';
import { LocationCapture } from './LocationCapture';
import { Field, FieldError, ServicesInput, colors, styles } from './ui';

export interface HelperDetails {
  type: HelperType | undefined;
  name: string;
  phone: string;
  services: string[];
  hours: string;
  location: LatLng | null;
}

export const EMPTY_DETAILS: HelperDetails = { type: undefined, name: '', phone: '', services: [], hours: '', location: null };

/** The helper-details part of signup, shared with the "Complete your profile" screen. */
export function HelperDetailsFields({
  value,
  onChange,
  errors,
  children,
}: {
  value: HelperDetails;
  onChange: (patch: Partial<HelperDetails>) => void;
  errors: Record<string, string>;
  /** Extra fields shown between the details and the location (signup puts email and password here). */
  children?: ReactNode;
}) {
  return (
    <>
      <View style={styles.field} accessibilityRole="radiogroup">
        <Text style={styles.label}>I am a</Text>
        <View style={[styles.row, { flexWrap: 'wrap' }]}>
          {HELPER_TYPES.map((t) => {
            const selected = value.type === t;
            return (
              <Pressable
                key={t}
                accessibilityRole="radio"
                accessibilityLabel={HELPER_TYPE_LABELS[t]}
                accessibilityState={{ checked: selected }}
                onPress={() => onChange({ type: t })}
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
        value={value.name}
        onChangeText={(name) => onChange({ name })}
        error={errors.name}
        autoComplete="name"
        textContentType="name"
        returnKeyType="next"
      />
      <Field
        label="Phone"
        value={value.phone}
        onChangeText={(phone) => onChange({ phone })}
        error={errors.phone}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
      />
      <ServicesInput value={value.services} onChange={(services) => onChange({ services })} />
      <Field
        label="Hours"
        hint="For example: Mon-Sat 9am-6pm, or 24 hours."
        value={value.hours}
        onChangeText={(hours) => onChange({ hours })}
        error={errors.hours}
        returnKeyType="next"
      />
      {children}
      <LocationCapture value={value.location} onChange={(location) => onChange({ location })} error={errors.location} />
    </>
  );
}
