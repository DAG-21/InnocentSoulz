'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getAdmin } from '../../lib/admin/auth';
import { isAdminClaims } from '../../lib/admin/claim';
import { MAX_CSV_BYTES, validateResourceCsv, type RowError } from '../../lib/admin/csv';
import { createServiceClient } from '../../lib/admin/service';
import { SETTING_LIMITS, validateSettings, type SettingKey } from '../../lib/admin/settings';
import { validatePlace, type PlaceErrors, type PlaceInput } from '../../lib/admin/places';
import { createSupabaseServer } from '../../lib/admin/supabaseServer';

// Every action below re-verifies the admin claim itself (getAdmin) before doing anything.
// Only async functions may be exported from this file.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idFrom = (formData: FormData, field: string): string | null => {
  const v = formData.get(field);
  return typeof v === 'string' && UUID.test(v) ? v : null;
};

export interface LoginState {
  error?: string;
}

export async function signIn(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = formData.get('email');
  const password = formData.get('password');
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return { error: 'Enter your email and password.' };
  }
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  // Same message for a wrong password and for a valid non-admin account.
  if (error || !data.user || !isAdminClaims(data.user.app_metadata)) {
    if (data?.user) await supabase.auth.signOut();
    return { error: 'Invalid credentials, or this account is not an admin.' };
  }
  redirect('/admin');
}

export async function signOut(): Promise<void> {
  const supabase = await createSupabaseServer();
  await supabase.auth.signOut();
  redirect('/admin/login');
}

export async function removeBlip(formData: FormData): Promise<void> {
  const admin = await getAdmin();
  if (!admin) redirect('/admin/login');
  const id = idFrom(formData, 'blipId');
  if (!id) redirect('/admin/blips?notice=invalid');
  // Photo objects can only be deleted with the service key, so refuse up front rather than orphan photos.
  const service = createServiceClient();
  if (!service) redirect('/admin/blips?notice=no-service-key');

  const { data: paths, error } = await admin.supabase.rpc('admin_remove_blip', { p_blip_id: id });
  if (error) redirect(`/admin/blips?notice=${error.code === 'P0002' ? 'gone' : 'error'}`);
  const photoPaths = (paths as string[] | null) ?? [];
  let notice = 'removed';
  if (photoPaths.length > 0) {
    const { error: storageError } = await service.storage.from('blip-photos').remove(photoPaths);
    if (storageError) {
      console.error('admin: blip removed but its photo objects could not be deleted', photoPaths, storageError.message);
      notice = 'photos-failed';
    }
  }
  revalidatePath('/admin', 'layout');
  redirect(`/admin/blips?notice=${notice}`);
}

export async function resolveAlert(formData: FormData): Promise<void> {
  const admin = await getAdmin();
  if (!admin) redirect('/admin/login');
  const id = idFrom(formData, 'alertId');
  if (!id) redirect('/admin/alerts?notice=invalid');
  const { error } = await admin.supabase.rpc('admin_resolve_alert', { p_alert_id: id });
  if (error && error.code !== 'P0002') redirect('/admin/alerts?notice=error');
  revalidatePath('/admin', 'layout');
}

export interface SettingsState {
  ok?: boolean;
  message?: string;
  errors?: Partial<Record<SettingKey, string>>;
}

export async function saveSettings(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const admin = await getAdmin();
  if (!admin) return { ok: false, message: 'Forbidden' };
  const get = (k: string) => {
    const v = formData.get(k);
    return typeof v === 'string' ? v : null;
  };
  const result = validateSettings({ alert_radius_m: get('alert_radius_m'), duplicate_radius_m: get('duplicate_radius_m') });
  if (!result.ok) return { ok: false, message: 'Settings were not saved. Fix the highlighted fields.', errors: result.errors };
  const rows = (Object.keys(SETTING_LIMITS) as SettingKey[]).map((key) => ({ key, value: result.values[key] }));
  const { error } = await admin.supabase.from('settings').upsert(rows, { onConflict: 'key' });
  if (error) return { ok: false, message: 'Settings were not saved (database error). Try again.' };
  revalidatePath('/admin/settings');
  return { ok: true, message: 'Settings saved. They apply to new reports immediately.' };
}

export interface ImportState {
  ok?: boolean;
  fatal?: string;
  imported?: number;
  duplicates?: number;
  errors?: RowError[];
  warnings?: RowError[];
  totalRows?: number;
}

export async function importResources(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const admin = await getAdmin();
  if (!admin) return { ok: false, fatal: 'Forbidden' };
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) return { ok: false, fatal: 'Choose a CSV file to import.' };
  if (file.size > MAX_CSV_BYTES) return { ok: false, fatal: `File is too large (limit ${MAX_CSV_BYTES / 1024} KB).` };

  const checked = validateResourceCsv(await file.text());
  if (checked.fatal) return { ok: false, fatal: checked.fatal };
  const totalRows = checked.rows.length + checked.errors.length + checked.duplicates;
  let imported = 0;
  let duplicates = checked.duplicates;
  if (checked.rows.length > 0) {
    const { data, error } = await admin.supabase.rpc('admin_import_resources', { p_rows: checked.rows });
    if (error) return { ok: false, fatal: 'The import failed and nothing was imported (database error).' };
    imported = (data as { inserted: number }).inserted;
    duplicates += (data as { duplicates: number }).duplicates;
  }
  revalidatePath('/admin/directory');
  return { ok: true, imported, duplicates, errors: checked.errors, warnings: checked.warnings, totalRows };
}

export async function deleteResource(formData: FormData): Promise<void> {
  const admin = await getAdmin();
  if (!admin) redirect('/admin/login');
  const id = idFrom(formData, 'resourceId');
  if (!id) return;
  const { error } = await admin.supabase.from('resources').delete().eq('id', id);
  if (error) redirect('/admin/directory?notice=error');
  revalidatePath('/admin/directory');
  redirect('/admin/directory?notice=deleted');
}

export interface PlaceState {
  message?: string;
  errors?: PlaceErrors;
  values?: PlaceInput;
}

/** Adds a place (no placeId) or saves changes to one, including a moved pin. */
export async function savePlace(_prev: PlaceState, formData: FormData): Promise<PlaceState> {
  const admin = await getAdmin();
  if (!admin) redirect('/admin/login');
  const text = (k: string) => {
    const v = formData.get(k);
    return typeof v === 'string' ? v : '';
  };
  const values: PlaceInput = {
    type: text('type'),
    name: text('name'),
    phone: text('phone'),
    address: text('address'),
    coords: text('coords'),
  };
  const rawId = text('placeId');
  const placeId = rawId === '' ? null : UUID.test(rawId) ? rawId : undefined;
  if (placeId === undefined) return { message: 'That place id is not valid.', values };
  const checked = validatePlace(values);
  if (!checked.ok) return { errors: checked.errors, message: 'Fix the highlighted fields.', values };
  const v = checked.value;
  const { error } = await admin.supabase.rpc('admin_save_resource', {
    p_id: placeId,
    p_type: v.type,
    p_name: v.name,
    p_phone: v.phone,
    p_address: v.address,
    p_lat: v.lat,
    p_lng: v.lng,
  });
  if (error) {
    return {
      message: error.code === 'P0002' ? 'That place no longer exists.' : 'The place was not saved (database error). Try again.',
      values,
    };
  }
  revalidatePath('/admin/directory');
  redirect('/admin/directory?notice=saved');
}
