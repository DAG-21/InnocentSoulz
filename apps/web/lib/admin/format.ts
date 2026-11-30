export const formatWhen = (iso: string | null): string => (iso ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : '');

export const formatCoords = (lat: number | null, lng: number | null): string =>
  lat == null || lng == null ? '' : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

// Notices come from the query string, so only these fixed codes are ever rendered (never the raw value).
const NOTICES: Record<string, { tone: 'ok' | 'error'; text: string }> = {
  removed: { tone: 'ok', text: 'The report and its photos were removed.' },
  'photos-failed': {
    tone: 'error',
    text: 'The report was removed, but some photo files could not be deleted from storage. Check the server log.',
  },
  'no-service-key': { tone: 'error', text: 'Removal is disabled: SUPABASE_SERVICE_ROLE_KEY is not configured on the server.' },
  saved: { tone: 'ok', text: 'The place was saved.' },
  deleted: { tone: 'ok', text: 'The place was deleted.' },
  gone: { tone: 'error', text: 'That report no longer exists.' },
  invalid: { tone: 'error', text: 'That request was not valid.' },
  error: { tone: 'error', text: 'Something went wrong. Try again.' },
};

export const noticeFor = (code: string | string[] | undefined) =>
  typeof code === 'string' && Object.hasOwn(NOTICES, code) ? NOTICES[code]! : null;
