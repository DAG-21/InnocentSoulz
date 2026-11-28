import { withDb } from './db';

// create-blip rate limits to 10 requests per hour per IP; every e2e run starts clean.
export default async function globalSetup() {
  await withDb((sql) => sql`delete from rate_limits`);
}
