// Deno edge entrypoint. All logic lives in handler.ts so it can be tested in Node.
// Internal: only callable with the service role key (see handler.ts).
import postgres from 'postgres';
import { handleNotifyHelpers, type Deps } from './handler.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`missing env var ${name}`);
  return value;
};

const deps: Deps = {
  sql: postgres(env('SUPABASE_DB_URL'), { prepare: false, max: 3 }),
  serviceRoleKey: env('SUPABASE_SERVICE_ROLE_KEY'),
  fetch: (input, init) => fetch(input, init),
};

Deno.serve((request) => handleNotifyHelpers(request, deps));
