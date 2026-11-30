import type { Sql } from 'postgres';
import { z } from 'zod';

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_BATCH_SIZE = 100;

export interface Deps {
  sql: Sql;
  /** Only callers presenting this key as a bearer token are served. */
  serviceRoleKey: string;
  fetch: typeof fetch;
}

const bodySchema = z.object({ blipId: z.string().uuid() });
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

interface Ticket {
  status?: string;
  details?: { error?: string };
}

export async function handleNotifyHelpers(request: Request, deps: Deps): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: 'method not allowed' });
  const auth = request.headers.get('authorization') ?? '';
  const match = /^Bearer (.+)$/.exec(auth);
  if (!deps.serviceRoleKey || !match || !safeEqual(match[1], deps.serviceRoleKey)) {
    return json(401, { error: 'service role key required' });
  }
  let parsed: z.SafeParseReturnType<unknown, z.infer<typeof bodySchema>>;
  try {
    parsed = bodySchema.safeParse(await request.json());
  } catch {
    return json(400, { error: 'invalid JSON' });
  }
  if (!parsed.success) return json(400, { error: 'blipId must be a uuid' });
  const { blipId } = parsed.data;

  try {
    const [blip] = await deps.sql<
      { animal_type: string; need: string; urgent: boolean; landmark: string | null }[]
    >`select animal_type, need, urgent, landmark from blips where id = ${blipId}`;
    if (!blip) return json(404, { error: 'blip not found' });
    // Never includes the reporter's phone or name.
    const title = `${blip.urgent ? 'URGENT: ' : ''}Animal needs help nearby`;
    const landmark = blip.landmark?.trim();
    const body = `${blip.animal_type} (${blip.need}) reported near you${landmark ? `, near ${landmark}` : ''}`;

    const tokens = await deps.sql<{ token: string }[]>`
      select distinct t.token
      from helpers_within(${blipId}::uuid) h
      join push_tokens t on t.helper_id = h.id`;
    const matched = await deps.sql<{ n: number }[]>`
      select count(*)::int as n from helpers_within(${blipId}::uuid)`;

    if (matched[0].n === 0) {
      await deps.sql`
        insert into admin_alerts (blip_id, kind) values (${blipId}, 'no_helper_in_range')
        on conflict (blip_id) where kind = 'no_helper_in_range' do nothing`;
      await deps.sql`update blips set helpers_reached = false where id = ${blipId}`;
      return json(200, { matched: 0, sent: 0, failed: 0 });
    }

    const messages = tokens.map(({ token }) => ({
      to: token,
      title,
      body,
      data: { blipId },
    }));

    let sent = 0;
    let failed = 0;
    const dead: string[] = [];
    for (let i = 0; i < messages.length; i += EXPO_BATCH_SIZE) {
      const batch = messages.slice(i, i + EXPO_BATCH_SIZE);
      try {
        const res = await deps.fetch(EXPO_PUSH_URL, {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify(batch),
        });
        if (!res.ok) throw new Error(`expo responded ${res.status}`);
        const { data } = (await res.json()) as { data?: Ticket[] };
        batch.forEach((m, idx) => {
          const ticket = data?.[idx];
          if (ticket?.status === 'ok') sent++;
          else {
            failed++;
            if (ticket?.details?.error === 'DeviceNotRegistered') dead.push(m.to);
          }
        });
      } catch (e) {
        failed += batch.length;
        console.error('expo push batch failed', e);
      }
    }
    if (dead.length > 0) await deps.sql`delete from push_tokens where token in ${deps.sql(dead)}`;
    // Helpers matched but nobody could be pushed (no tokens, or every push failed): tell staff.
    if (sent === 0) {
      await deps.sql`
        insert into admin_alerts (blip_id, kind) values (${blipId}, 'no_helper_reached')
        on conflict (blip_id) where kind = 'no_helper_reached' do nothing`;
    }
    await deps.sql`update blips set helpers_reached = ${sent > 0} where id = ${blipId}`;
    return json(200, { matched: matched[0].n, sent, failed });
  } catch (e) {
    console.error('notify-helpers failed', e);
    return json(500, { error: 'internal error' });
  }
}
