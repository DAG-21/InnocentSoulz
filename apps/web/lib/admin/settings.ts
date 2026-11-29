export const SETTING_LIMITS = {
  alert_radius_m: { min: 100, max: 50_000, label: 'Alert radius (metres)' },
  duplicate_radius_m: { min: 0, max: 1000, label: 'Duplicate radius (metres)' },
} as const;

export type SettingKey = keyof typeof SETTING_LIMITS;
export type SettingValues = Record<SettingKey, number>;
export type SettingsResult =
  | { ok: true; values: SettingValues }
  | { ok: false; errors: Partial<Record<SettingKey, string>> };

/** Strict integer parse: digits only (no sign, decimals, exponent or hex). */
export function validateSettings(input: Record<SettingKey, string | null | undefined>): SettingsResult {
  const values: Partial<SettingValues> = {};
  const errors: Partial<Record<SettingKey, string>> = {};
  for (const key of Object.keys(SETTING_LIMITS) as SettingKey[]) {
    const { min, max, label } = SETTING_LIMITS[key];
    const raw = typeof input[key] === 'string' ? input[key]!.trim() : '';
    const n = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(n) || n < min || n > max) {
      errors[key] = `${label} must be a whole number from ${min} to ${max}.`;
    } else {
      values[key] = n;
    }
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, values: values as SettingValues };
}
