export type TrackStatus = 'open' | 'responding' | 'attended';

/** `null`/`undefined` while notification is still running; `false` when no helper could be alerted. */
export type HelpersReached = boolean | null | undefined;

export function statusText(status: TrackStatus, helpersReached: HelpersReached, need?: string): string {
  if (status === 'responding') return 'A helper is responding.';
  if (status === 'attended') return 'Attended. The animal has been helped.';
  if (need === 'lost') return 'Open. No helpers are alerted for a lost animal. Our staff have been notified.';
  if (helpersReached === true) return 'Open. Nearby helpers have been alerted.';
  if (helpersReached === false) {
    return 'Open. We could not reach a nearby helper yet. Our staff have been notified. Please use the nearest help listed below.';
  }
  return 'Open. We are alerting nearby helpers.';
}

export function noResourcesText(helpersReached: HelpersReached, need?: string): string {
  const base = 'We do not have clinics, NGOs or ambulances listed yet.';
  if (need === 'lost') return `${base} No helpers are alerted for a lost animal. Our staff have been notified.`;
  if (helpersReached === true) return `${base} Helpers have been alerted.`;
  if (helpersReached === false) return `${base} No helper could be reached yet, and our staff have been notified.`;
  return `${base} We are still alerting helpers.`;
}

/**
 * Best-effort reporter IP from the web server's own incoming request: the platform header, else the entry
 * appended by the nearest proxy (the first x-forwarded-for entry is client-controlled). Mirrors the edge
 * functions' policy in supabase/functions/_shared/http.ts.
 */
export function reporterIp(h: { get(name: string): string | null }): string | undefined {
  const platform = (h.get('cf-connecting-ip') ?? h.get('x-real-ip'))?.trim();
  if (platform) return platform;
  const hops = h
    .get('x-forwarded-for')
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return hops?.[hops.length - 1] || undefined;
}

/** Headers the track-blip function trusts only together with the shared secret. */
export function trackForwardHeaders(ip: string | undefined, secret: string | undefined): Record<string, string> {
  return ip && secret ? { 'x-reporter-ip': ip, 'x-track-secret': secret } : {};
}

/** Success copy for a lost-animal report: it is shown on the map and staff are told, but no helper is alerted. */
export const LOST_REPORT_TEXT =
  'No helpers are alerted for a lost animal. Our staff were notified and your report is now on the map.';
