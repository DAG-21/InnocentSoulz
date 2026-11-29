import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';

// DB-backed concurrency tests for claim_blip / mark_attended (pgTAP cannot run two sessions).
const URL = 'postgresql://postgres:postgres@127.0.0.1:55322/postgres';
const admin = postgres(URL, { onnotice: () => {}, max: 1 });
const H1 = 'eeeeeeee-0000-0000-0000-0000000000a1';
const H2 = 'eeeeeeee-0000-0000-0000-0000000000a2';
const BLIP = 'eeeeeeee-0000-0000-0000-0000000000b1';
const conns = [postgres(URL, { onnotice: () => {}, max: 1 }), postgres(URL, { onnotice: () => {}, max: 1 }), postgres(URL, { onnotice: () => {}, max: 1 })];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Tx = postgres.TransactionSql;
// Run work as an authenticated helper inside a transaction on one dedicated connection.
const asHelper = <T>(conn: postgres.Sql, helper: string, work: (tx: Tx) => Promise<T>) =>
  conn.begin(async (tx) => {
    await tx`set local role authenticated`;
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: helper, role: 'authenticated' })}, true)`;
    return work(tx);
  }) as Promise<T>;

beforeEach(async () => {
  await admin`delete from blips where id = ${BLIP}`;
  await admin`delete from auth.users where id in (${H1}, ${H2})`;
  for (const [id, n] of [[H1, 1], [H2, 2]] as const) {
    await admin`insert into auth.users (id, instance_id, aud, role, email)
      values (${id}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${`conc${n}@example.com`})`;
    await admin`insert into helpers (id, type, name, phone) values (${id}, 'volunteer', ${`conc${n}`}, ${`+9${n}`})`;
  }
  await admin`insert into blips (id, location, animal_type, need)
    values (${BLIP}, 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured')`;
});

afterAll(async () => {
  await admin`delete from blips where id = ${BLIP}`;
  await admin`delete from auth.users where id in (${H1}, ${H2})`;
  await Promise.all([admin.end(), ...conns.map((c) => c.end())]);
});

describe('concurrent mark_attended', () => {
  it('two helpers at the same time end with one consistent attended record', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let aHoldsLock!: () => void;
    const aLocked = new Promise<void>((r) => (aHoldsLock = r));

    // A attends and keeps its transaction open, holding the row lock.
    const a = asHelper(conns[0], H1, async (tx) => {
      await tx`select mark_attended(${BLIP}, 'note from h1')`;
      aHoldsLock();
      await gate;
    });
    await aLocked;

    // B starts while A is uncommitted and must wait on the lock.
    let bDone = false;
    const b = asHelper(conns[1], H2, async (tx) => {
      await tx`select mark_attended(${BLIP}, 'note from h2')`;
    }).then(() => (bDone = true));

    await sleep(500);
    expect(bDone).toBe(false); // blocked behind A's lock
    release();
    await expect(Promise.all([a, b])).resolves.toBeDefined();

    const rows = await admin`select status, attended_by, attended_at, attended_note from blips where id = ${BLIP}`;
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('attended');
    expect(rows[0].attended_by).toBe(H1);
    expect(rows[0].attended_note).toBe('note from h1');
    expect(rows[0].attended_at).toBeInstanceOf(Date);
  });

  it('unsynchronised simultaneous calls also end with exactly one winner and no error', async () => {
    const results = await Promise.allSettled([
      asHelper(conns[0], H1, (tx) => tx`select mark_attended(${BLIP}, 'n1')`),
      asHelper(conns[1], H2, (tx) => tx`select mark_attended(${BLIP}, 'n2')`),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    const [row] = await admin`select status, attended_by, attended_note from blips where id = ${BLIP}`;
    expect(row.status).toBe('attended');
    expect([H1, H2]).toContain(row.attended_by);
    expect(row.attended_note).toBe(row.attended_by === H1 ? 'n1' : 'n2');
  });
});

describe('concurrent claim_blip', () => {
  it('simultaneous claims leave one response row per helper and a responding blip', async () => {
    const results = await Promise.allSettled([
      asHelper(conns[0], H1, (tx) => tx`select claim_blip(${BLIP})`),
      asHelper(conns[1], H2, (tx) => tx`select claim_blip(${BLIP})`),
      asHelper(conns[2], H1, (tx) => tx`select claim_blip(${BLIP})`), // same helper twice at once
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    const rows = await admin`select helper_id from blip_responses where blip_id = ${BLIP} order by helper_id`;
    expect(rows.map((r) => r.helper_id)).toEqual([H1, H2]);
    const [blip] = await admin`select status from blips where id = ${BLIP}`;
    expect(blip.status).toBe('responding');
  });

  it('a claim racing an attend never reopens the blip', async () => {
    await Promise.all([
      asHelper(conns[0], H1, (tx) => tx`select mark_attended(${BLIP})`),
      asHelper(conns[1], H2, (tx) => tx`select claim_blip(${BLIP})`),
    ]);
    const [blip] = await admin`select status from blips where id = ${BLIP}`;
    expect(blip.status).toBe('attended');
  });
});
