import postgres from 'postgres';
import { assertLoopbackDbUrl } from '../lib/loopback';

export const DB_URL = assertLoopbackDbUrl(
  process.env.E2E_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:55322/postgres',
);

export async function withDb<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(DB_URL, { max: 1 });
  try {
    return await fn(sql);
  } finally {
    await sql.end();
  }
}
