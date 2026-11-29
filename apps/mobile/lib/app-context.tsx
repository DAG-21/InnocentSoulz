import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';

interface AppState {
  client: SupabaseClient;
  /** undefined while the persisted session is still being read. */
  session: Session | null | undefined;
  /**
   * Run a signup. Auth events are held back until it finishes, so the app only opens the inbox
   * once the helpers row exists (and stays on the signup screen if it failed).
   */
  runSignup: <T>(fn: () => Promise<T>) => Promise<T>;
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
    const { data } = client.auth.onAuthStateChange((_event, next) => {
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

  const value = useMemo(() => ({ client, session, runSignup }), [client, session, runSignup]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside <AppProvider>');
  return v;
}
