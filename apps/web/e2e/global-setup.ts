import { withDb } from './db';

const FUNCTIONS_URL = 'http://127.0.0.1:55321/functions/v1';

export default async function globalSetup() {
  try {
    await fetch(`${FUNCTIONS_URL}/create-blip`, { method: 'OPTIONS' });
  } catch {
    throw new Error('The local Supabase stack is not reachable. Run `npx --yes supabase start` first (see apps/web/README.md).');
  }
  // create-blip rate limits to 10 requests per hour per IP; every e2e run starts clean.
  await withDb((sql) => sql`delete from rate_limits`);
}
