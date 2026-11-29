import type { Session, SupabaseClient } from '@supabase/supabase-js';

/** Hex EWKB for POINT(lng lat) SRID 4326, as PostgREST returns a geography column. */
export function encodeEwkb(lat: number, lng: number): string {
  const buf = new DataView(new ArrayBuffer(25));
  buf.setUint8(0, 1);
  buf.setUint32(1, 0x20000001, true);
  buf.setUint32(5, 4326, true);
  buf.setFloat64(9, lng, true);
  buf.setFloat64(17, lat, true);
  let hex = '';
  for (let i = 0; i < 25; i++) hex += buf.getUint8(i).toString(16).padStart(2, '0');
  return hex.toUpperCase();
}

type Row = Record<string, any>;

/** Minimal in-memory stand-in for the parts of supabase-js the helper app uses. */
export function createFakeClient() {
  const state = {
    users: new Map<string, { id: string; email: string; password: string }>(),
    helpers: new Map<string, Row>(),
    inserts: [] as Row[],
    session: null as Session | null,
    alertRadius: 5000 as number | null,
    listeners: new Set<(event: string, s: Session | null) => void>(),
    signUps: 0,
    requireConfirmation: false,
  };

  const emit = (event: string) => state.listeners.forEach((l) => l(event, state.session));
  const startSession = (u: { id: string; email: string }) => {
    state.session = { access_token: 't', refresh_token: 'r', user: { id: u.id, email: u.email } } as unknown as Session;
  };

  const auth = {
    async getSession() {
      return { data: { session: state.session }, error: null };
    },
    onAuthStateChange(cb: (event: string, s: Session | null) => void) {
      state.listeners.add(cb);
      return { data: { subscription: { unsubscribe: () => state.listeners.delete(cb) } } };
    },
    async signUp({ email, password }: { email: string; password: string }) {
      state.signUps++;
      if ([...state.users.values()].some((u) => u.email === email)) {
        return { data: { user: null, session: null }, error: { message: 'User already registered' } };
      }
      const user = { id: `user-${state.users.size + 1}`, email, password };
      state.users.set(user.id, user);
      if (state.requireConfirmation) return { data: { user: { id: user.id }, session: null }, error: null };
      startSession(user);
      emit('SIGNED_IN');
      return { data: { user: { id: user.id }, session: state.session }, error: null };
    },
    async signInWithPassword({ email, password }: { email: string; password: string }) {
      const user = [...state.users.values()].find((u) => u.email === email && u.password === password);
      if (!user) return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
      startSession(user);
      emit('SIGNED_IN');
      return { data: { user: { id: user.id }, session: state.session }, error: null };
    },
    async signOut() {
      state.session = null;
      emit('SIGNED_OUT');
      return { error: null };
    },
  };

  function from(table: string) {
    let op: 'select' | 'insert' | 'update' = 'select';
    let payload: Row = {};
    let eq: [string, any] | null = null;
    const b: any = {
      select: () => b,
      insert: (p: Row) => ((op = 'insert'), (payload = p), b),
      update: (p: Row) => ((op = 'update'), (payload = p), b),
      eq: (col: string, v: any) => ((eq = [col, v]), b),
      maybeSingle: async () => run(true),
      then: (res: any, rej: any) => run(false).then(res, rej),
    };

    async function run(single: boolean): Promise<{ data: any; error: any }> {
      if (table === 'settings') {
        return { data: state.alertRadius == null ? null : { value: state.alertRadius }, error: null };
      }
      const uid = state.session?.user.id;
      if (op === 'insert') {
        if (!uid || payload.id !== uid) return { data: null, error: { message: 'row-level security violation' } };
        state.inserts.push(payload);
        state.helpers.set(uid, { ...payload, status: 'verified' });
        return { data: null, error: null };
      }
      const row = eq ? state.helpers.get(eq[1]) : undefined;
      const visible = row && row.id === uid ? row : undefined;
      if (op === 'update') {
        if (!visible) return { data: [], error: null };
        Object.assign(visible, payload);
        return { data: [{ id: visible.id }], error: null };
      }
      void single;
      if (!visible) return { data: null, error: null };
      const m = /^SRID=4326;POINT\((\S+) (\S+)\)$/.exec(String(visible.base_location));
      return { data: m ? { ...visible, base_location: encodeEwkb(Number(m[2]), Number(m[1])) } : visible, error: null };
    }
    return b;
  }

  const client = { auth, from } as unknown as SupabaseClient;
  return {
    client,
    state,
    reset() {
      state.users.clear();
      state.helpers.clear();
      state.inserts.length = 0;
      state.session = null;
      state.alertRadius = 5000;
      state.signUps = 0;
      state.requireConfirmation = false;
    },
    /** A signed-in account with no helpers row (failed half-way signup). */
    seedOrphan() {
      const user = { id: 'user-orphan', email: 'orphan@example.test', password: 'password123' };
      state.users.set(user.id, user);
      startSession(user);
    },
    /** A signed-in helper with a stored profile, as after a previous signup. */
    seedHelper(over: Row = {}) {
      const user = { id: 'user-seed', email: 'seed@example.test', password: 'password123' };
      state.users.set(user.id, user);
      state.helpers.set(user.id, {
        id: user.id,
        type: 'clinic',
        name: 'Paws Clinic',
        phone: '+91 98765 43210',
        services: ['first aid'],
        hours: '9-5',
        base_location: encodeEwkb(12.5, 77.5),
        status: 'verified',
        ...over,
      });
      startSession(user);
    },
  };
}

export const fake = createFakeClient();
