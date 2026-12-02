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
    /** What blips_in_my_area would return (the RPC does the radius filtering, not the fake). */
    blips: [] as Row[],
    tokens: new Map<string, string>(),
    /** Live-location rows by helper id (share_live_location / stop_sharing_location). */
    live: new Map<string, { lat: number; lng: number }>(),
    /** `${helperId}:${blipId}` for every claim_blip. */
    claims: new Set<string>(),
    /** Reporter contact by blip id, returned by blip_contact only to a claiming helper. */
    contacts: {} as Record<
      string,
      { contact_phone: string | null; reporter_name: string | null; still_there?: boolean | null; can_stay?: boolean | null }
    >,
    rpcCalls: [] as { name: string; args: Row }[],
    /** Make an RPC fail with this message, by function name. */
    rpcErrors: {} as Record<string, string>,
    /** When set, RPCs wait for it before answering (to hold a request in flight). */
    gate: null as Promise<void> | null,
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

  async function rpc(name: string, args: Row = {}): Promise<{ data: any; error: any }> {
    state.rpcCalls.push({ name, args });
    if (state.gate) await state.gate;
    if (state.rpcErrors[name]) return { data: null, error: { message: state.rpcErrors[name] } };
    const uid = state.session?.user.id;
    if (!uid) return { data: null, error: { message: 'permission denied', code: '42501' } };
    const blip = state.blips.find((b) => b.id === args.p_blip_id);
    switch (name) {
      case 'blips_in_my_area':
        return { data: state.blips.filter((b) => b.status !== 'attended').map((b) => ({ ...b })), error: null };
      case 'claim_blip':
        if (!blip) return { data: null, error: { message: 'blip not found' } };
        if (blip.status === 'open') blip.status = 'responding';
        state.claims.add(`${uid}:${blip.id}`);
        return { data: null, error: null };
      case 'mark_attended':
        if (!blip) return { data: null, error: { message: 'blip not found' } };
        blip.status = 'attended';
        blip.attended_note = args.p_note;
        return { data: null, error: null };
      case 'blip_contact':
        return {
          data: state.claims.has(`${uid}:${args.p_blip_id}`) && state.contacts[args.p_blip_id] ? [state.contacts[args.p_blip_id]] : [],
          error: null,
        };
      case 'share_live_location':
        state.live.set(uid, { lat: args.p_lat, lng: args.p_lng });
        return { data: null, error: null };
      case 'stop_sharing_location':
        state.live.delete(uid);
        return { data: null, error: null };
      case 'unregister_push_token':
        if (state.tokens.get(args.p_token) === uid) state.tokens.delete(args.p_token);
        return { data: null, error: null };
      case 'register_push_token':
        state.tokens.set(args.p_token, uid);
        return { data: null, error: null };
      default:
        return { data: null, error: { message: `unknown rpc ${name}` } };
    }
  }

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
      if (table === 'public_blips') {
        const row = state.blips.find((b) => b.id === eq?.[1] && b.status !== 'attended');
        return { data: row ? { ...row } : null, error: null };
      }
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

  const client = { auth, from, rpc } as unknown as SupabaseClient;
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
      state.blips = [];
      state.tokens.clear();
      state.live.clear();
      state.claims.clear();
      state.contacts = {};
      state.rpcCalls.length = 0;
      state.rpcErrors = {};
      state.gate = null;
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
