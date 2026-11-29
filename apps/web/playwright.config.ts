import { defineConfig } from '@playwright/test';

const PORT = 3417;
// Local Supabase demo anon key (public, identical on every local stack).
const LOCAL_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

// Local Supabase demo service-role key (public, identical on every local stack). Only the admin photo-removal
// action reads it, server-side.
const LOCAL_SERVICE_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    permissions: ['camera', 'geolocation'],
    geolocation: { latitude: 19.076, longitude: 72.8777 }, // Mumbai
    launchOptions: {
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: [
    {
      // Edge functions in the real Deno runtime; vendors packages/shared first. Needs `supabase start` running.
      command: 'pnpm --dir ../.. functions:serve',
      wait: { stdout: /Using supabase-edge-runtime/ },
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      command: `pnpm exec next dev -p ${PORT}`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NEXT_PUBLIC_FUNCTIONS_URL: 'http://127.0.0.1:55321/functions/v1',
        NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:55321',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: LOCAL_ANON_KEY,
        NEXT_PUBLIC_TURNSTILE_SITEKEY: '1x00000000000000000000AA',
        SUPABASE_SERVICE_ROLE_KEY: LOCAL_SERVICE_KEY,
        TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      },
    },
  ],
});
