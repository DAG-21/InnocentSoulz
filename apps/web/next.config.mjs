import { PHASE_PRODUCTION_BUILD } from 'next/constants.js';

// NEXT_PUBLIC_* values are inlined into the client bundle at build time, so a production
// build without them would ship a broken (or, for Turnstile, fail-closed) app. Fail early and clearly.
const REQUIRED_AT_BUILD = [
  'NEXT_PUBLIC_TURNSTILE_SITEKEY',
  'NEXT_PUBLIC_FUNCTIONS_URL',
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
];

/** @type {(phase: string) => import('next').NextConfig} */
export default function nextConfig(phase) {
  if (phase === PHASE_PRODUCTION_BUILD) {
    const missing = REQUIRED_AT_BUILD.filter((name) => !process.env[name]);
    if (missing.length > 0) {
      console.error(
        `\nBuild aborted: missing required environment variables:\n${missing.map((m) => `  - ${m}`).join('\n')}\n` +
          'NEXT_PUBLIC_* values are inlined at build time. Set them (see apps/web/.env.example) and run the build again.\n',
      );
      process.exit(1);
    }
  }
  return {
    transpilePackages: ['shared'],
    async headers() {
      // The tracking token is a secret in the URL.
      return [
        {
          // Admin pages: private, never cached or indexed, never framed.
          source: '/admin/:path*',
          headers: [
            { key: 'Cache-Control', value: 'no-store, max-age=0' },
            { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
            { key: 'X-Frame-Options', value: 'DENY' },
            { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
            { key: 'Referrer-Policy', value: 'no-referrer' },
          ],
        },
        {
          source: '/track/:path*',
          headers: [
            { key: 'Referrer-Policy', value: 'no-referrer' },
            { key: 'Cache-Control', value: 'no-store, max-age=0' },
            { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          ],
        },
      ];
    },
  };
}
