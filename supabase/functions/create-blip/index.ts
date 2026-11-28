// Deno edge entrypoint. All logic lives in handler.ts so it can be tested in Node.
import postgres from 'postgres';
import { handleCreateBlip, type Deps } from './handler.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`missing env var ${name}`);
  return value;
};

const supabaseUrl = env('SUPABASE_URL');
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
const sql = postgres(env('SUPABASE_DB_URL'), { prepare: false, max: 3 });

const deps: Deps = {
  sql,
  ipSalt: env('IP_HASH_SALT'),
  allowedOrigin: Deno.env.get('ALLOWED_ORIGIN') ?? '*', // set a real origin in production
  now: () => new Date(),
  async verifyTurnstile(token, ip) {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: env('TURNSTILE_SECRET_KEY'), response: token, remoteip: ip }),
    });
    if (!res.ok) return false;
    return ((await res.json()) as { success?: boolean }).success === true;
  },
  async uploadPhoto(path, bytes, contentType) {
    const res = await fetch(`${supabaseUrl}/storage/v1/object/blip-photos/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${serviceKey}`, 'content-type': contentType, 'x-upsert': 'true' },
      body: bytes as BodyInit,
    });
    if (!res.ok) throw new Error(`photo upload failed: ${res.status}`);
  },
  async notify(blipId) {
    // Fire-and-forget; notify-helpers is built in Task 4.
    await fetch(`${supabaseUrl}/functions/v1/notify-helpers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ blipId }),
    });
  },
};

Deno.serve((request) => handleCreateBlip(request, deps));
