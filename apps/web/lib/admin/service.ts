import 'server-only';
import { createClient } from '@supabase/supabase-js';

/**
 * Service-role client. Server-only, and used for exactly one thing: deleting photo objects from the storage
 * bucket after an admin removed a blip. Everything else runs as the admin's own session under RLS.
 */
export function createServiceClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '', key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
