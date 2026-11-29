// Deno edge entrypoint. All logic lives in handler.ts so it can be tested in Node.
// Public endpoint: deploy with --no-verify-jwt.
import postgres from 'postgres';
import { handleTrackBlip, type Deps } from './handler.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`missing env var ${name}`);
  return value;
};

const sql = postgres(env('SUPABASE_DB_URL'), { prepare: false, max: 3 });

const deps: Deps = {
  sql,
  ipSalt: env('IP_HASH_SALT'),
  proxySecret: Deno.env.get('TRACK_PROXY_SECRET') || undefined, // optional; see docs/deploy.md
  allowedOrigin: Deno.env.get('ALLOWED_ORIGIN') ?? '*', // set a real origin in production
  now: () => new Date(),
};

Deno.serve((request) => handleTrackBlip(request, deps));
