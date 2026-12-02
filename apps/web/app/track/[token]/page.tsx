import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { reporterIp, statusText, trackForwardHeaders, type HelpersReached } from '../../../lib/tracking';
import NearestResources from '../../../components/NearestResources';
import AutoRefresh from '../../../components/AutoRefresh';

// The token in the URL is a secret: never index, never send it as a referrer, never cache.
export const metadata = {
  title: 'Your report',
  robots: { index: false, follow: false },
  referrer: 'no-referrer' as const,
};
export const dynamic = 'force-dynamic';

interface Tracking {
  id: string;
  status: 'open' | 'responding' | 'attended';
  createdAt: string;
  animalType: string;
  need: string;
  helpersReached: HelpersReached;
  lat: number;
  lng: number;
  responders: { name: string; type: string }[];
  attendedAt?: string;
}

const utc = (iso: string) => `${new Date(iso).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

async function fetchTracking(token: string): Promise<Tracking | 'missing' | 'error'> {
  const base = process.env.NEXT_PUBLIC_FUNCTIONS_URL;
  if (!base) return 'error';
  try {
    // Server-side fetch: forward the reporter's IP (trusted by the function only with the shared secret) so
    // each reporter gets their own rate-limit bucket instead of all sharing this host's egress IP.
    const forward = trackForwardHeaders(reporterIp(await headers()), process.env.TRACK_PROXY_SECRET);
    const res = await fetch(`${base}/track-blip?token=${encodeURIComponent(token)}`, {
      cache: 'no-store',
      headers: forward,
    });
    if (res.status === 404) return 'missing';
    if (!res.ok) return 'error';
    return (await res.json()) as Tracking;
  } catch {
    return 'error';
  }
}

export default async function TrackPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const result = await fetchTracking(token);
  if (result === 'missing') notFound();
  if (result === 'error') {
    return (
      <>
        <AutoRefresh />
        <h1>Your report</h1>
        <p role="alert">We could not load your report right now. Please refresh this page in a moment.</p>
      </>
    );
  }
  const t = result;
  return (
    <>
      <AutoRefresh />
      <h1>Thank you, your report was sent</h1>
      <p>Keep this page&apos;s link to follow progress. Anyone with the link can see it.</p>
      <p role="status" data-testid="track-status">
        <strong>Status:</strong> {statusText(t.status, t.helpersReached, t.need)}
      </p>
      <dl className="track-meta">
        <dt>Animal</dt>
        <dd>
          {t.animalType}, {t.need}
        </dd>
        <dt>Reported</dt>
        <dd>
          <time dateTime={t.createdAt}>{utc(t.createdAt)}</time>
        </dd>
        {t.attendedAt && (
          <>
            <dt>Attended</dt>
            <dd>
              <time dateTime={t.attendedAt}>{utc(t.attendedAt)}</time>
            </dd>
          </>
        )}
      </dl>
      <h2>Helpers responding</h2>
      {t.responders.length === 0 ? (
        <p>No helper has responded yet.</p>
      ) : (
        <ul data-testid="responders">
          {t.responders.map((r, i) => (
            <li key={i}>
              {r.name} ({r.type})
            </li>
          ))}
        </ul>
      )}
      <NearestResources lat={t.lat} lng={t.lng} helpersReached={t.helpersReached} need={t.need} />
    </>
  );
}
