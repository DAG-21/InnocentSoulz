/** True only when the Supabase Auth `app_metadata.role` is exactly the string "admin" (set server-side only). */
export function isAdminClaims(appMetadata: unknown): boolean {
  return (
    typeof appMetadata === 'object' &&
    appMetadata !== null &&
    (appMetadata as Record<string, unknown>).role === 'admin'
  );
}
