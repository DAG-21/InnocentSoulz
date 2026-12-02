import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { fetchMyHelper } from './helpers';
import { haltLiveSharingLocally } from './location';

interface AppState {
  client: SupabaseClient;
  /** undefined while the persisted session is still being read. */
  session: Session | null | undefined;
  /**
   * Run a signup. Auth events are held back until it finishes, so the app only opens the inbox
   * once the helpers row exists (and stays on the signup screen if it failed).
   */
  runSignup: <T>(fn: () => Promise<T>) => Promise<T>;
  /** For a signed-in user: whether their helpers row exists (undefined while checking). */
  hasProfile: boolean | undefined;
  profileError: string | undefined;
  /** Re-check the helpers row (after creating it, or to retry a failed check). */
  refreshProfile: () => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ client, children }: { client: SupabaseClient; children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const holding = useRef(false);

  useEffect(() => {
    let active = true;
    client.auth.getSession().then(({ data }) => {
      if (active && !holding.current) setSession(data.session ?? null);
    });
    const { data } = client.auth.onAuthStateChange((event, next) => {
      // A sign-out we did not start (token expiry): stop the 60 s update loop locally.
      if (event === 'SIGNED_OUT') haltLiveSharingLocally();
      if (!holding.current) setSession(next ?? null);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [client]);

  const runSignup = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T> => {
      holding.current = true;
      try {
        return await fn();
      } finally {
        holding.current = false;
        const { data } = await client.auth.getSession();
        setSession(data.session ?? null);
      }
    },
    [client],
  );

  const userId = session?.user.id;
  const [hasProfile, setHasProfile] = useState<boolean | undefined>();
  const [profileError, setProfileError] = useState<string>();

  const refreshProfile = useCallback(async () => {
    if (!userId) return;
    setProfileError(undefined);
    try {
      setHasProfile(!!(await fetchMyHelper(client, userId)));
    } catch (e) {
      setProfileError(e instanceof Error ? e.message : 'Could not load your profile.');
    }
  }, [client, userId]);

  useEffect(() => {
    setHasProfile(undefined);
    setProfileError(undefined);
    if (userId) void refreshProfile();
  }, [userId, refreshProfile]);

  const value = useMemo(
    () => ({ client, session, runSignup, hasProfile, profileError, refreshProfile }),
    [client, session, runSignup, hasProfile, profileError, refreshProfile],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside <AppProvider>');
  return v;
}
