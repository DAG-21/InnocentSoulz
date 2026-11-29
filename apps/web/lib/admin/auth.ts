import 'server-only';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { isAdminClaims } from './claim';
import { createSupabaseServer } from './supabaseServer';

export interface AdminContext {
  supabase: SupabaseClient;
  user: User;
}

/**
 * The signed-in admin, or null. getUser() asks the Auth server to validate the token (cookies alone are not
 * trusted), and the admin claim is app_metadata.role, which users cannot edit.
 */
export async function getAdmin(): Promise<AdminContext | null> {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user || !isAdminClaims(data.user.app_metadata)) return null;
  return { supabase, user: data.user };
}

/** For pages and layouts: re-verified on every render (a layout alone is not re-run on client navigation). */
export const requireAdmin = cache(async (): Promise<AdminContext> => {
  const admin = await getAdmin();
  if (!admin) redirect('/admin/login');
  return admin;
});
