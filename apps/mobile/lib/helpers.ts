import type { SupabaseClient } from '@supabase/supabase-js';
import type { HelperType } from 'shared';
import { parseGeographyPoint, toEwkt, type LatLng } from './geo';
import type { ProfileFields, SignupInput } from './validation';

// Everything the app reads or writes about a helper goes through this module. `status` is
// deliberately never selected or written: verification is deferred and RLS/trigger own it.
const PROFILE_COLUMNS = 'id, type, name, phone, services, hours, base_location';

export interface HelperProfile {
  id: string;
  type: HelperType;
  name: string;
  phone: string;
  services: string[];
  hours: string;
  location: LatLng | null;
}

function toProfile(row: Record<string, any>): HelperProfile {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    phone: row.phone,
    services: row.services ?? [],
    hours: row.hours ?? '',
    location: parseGeographyPoint(row.base_location),
  };
}

export async function fetchMyHelper(client: SupabaseClient, userId: string): Promise<HelperProfile | null> {
  const { data, error } = await client.from('helpers').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toProfile(data) : null;
}

/** Insert the caller's own helpers row (RLS: id = auth.uid(); status omitted so it defaults to 'verified'). */
export async function createHelperRow(
  client: SupabaseClient,
  userId: string,
  input: Pick<SignupInput, 'type' | 'name' | 'phone' | 'services' | 'hours' | 'location'>,
): Promise<void> {
  const { error } = await client.from('helpers').insert({
    id: userId,
    type: input.type,
    name: input.name,
    phone: input.phone,
    services: input.services,
    hours: input.hours || null,
    base_location: toEwkt(input.location),
  });
  if (error) throw new Error(error.message);
}

export async function updateMyHelper(
  client: SupabaseClient,
  userId: string,
  fields: ProfileFields,
  location?: LatLng,
): Promise<void> {
  const patch: Record<string, unknown> = {
    name: fields.name,
    phone: fields.phone,
    services: fields.services,
    hours: fields.hours || null,
  };
  if (location) patch.base_location = toEwkt(location);
  // Select the row back: RLS filters a forbidden update to zero rows without an error.
  const { data, error } = await client.from('helpers').update(patch).eq('id', userId).select('id');
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error('Your profile could not be updated.');
}

const EXISTS = 'An account with this email already exists. Sign in instead.';

/**
 * Create the auth user and the helpers row. Recovers the "account exists but the helpers row was
 * never written" case (a previous attempt failed half way): we sign in and finish it. On any
 * failure after the account is created we sign out so the app stays on the signup screen.
 */
export async function signUpHelper(client: SupabaseClient, input: SignupInput): Promise<string> {
  const { email, password } = input;
  let userId: string | undefined;

  const signUp = await client.auth.signUp({ email, password });
  if (signUp.error) {
    if (!/already registered|already exists/i.test(signUp.error.message)) throw new Error(signUp.error.message);
    const signIn = await client.auth.signInWithPassword({ email, password });
    if (signIn.error) throw new Error(EXISTS);
    userId = signIn.data.user?.id;
    if (userId && (await fetchMyHelper(client, userId))) {
      await client.auth.signOut();
      throw new Error(EXISTS);
    }
  } else {
    userId = signUp.data.user?.id;
    if (!signUp.data.session) {
      throw new Error('Check your email and confirm your account, then sign in. You will finish setting up your helper profile after you sign in.');
    }
  }
  if (!userId) throw new Error('Sign up failed. Please try again.');

  try {
    await createHelperRow(client, userId, input);
  } catch (e) {
    await client.auth.signOut();
    throw e;
  }
  return userId;
}

export async function signInHelper(client: SupabaseClient, email: string, password: string): Promise<void> {
  const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(error.message);
}

/** Reads settings.alert_radius_m (anon-readable). Returns null if unavailable; callers show a neutral label. */
export async function fetchAlertRadiusM(client: SupabaseClient): Promise<number | null> {
  try {
    const { data } = await client.from('settings').select('value').eq('key', 'alert_radius_m').maybeSingle();
    const n = Number(data?.value);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}
