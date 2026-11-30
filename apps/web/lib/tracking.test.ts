import { describe, expect, it } from 'vitest';
import { noResourcesText, reporterIp, statusText, trackForwardHeaders } from './tracking';

const hdr = (o: Record<string, string>) => ({ get: (n: string) => o[n] ?? null });

describe('statusText', () => {
  it('for a lost animal says no helpers are alerted and staff were notified', () => {
    expect(statusText('open', null, 'lost')).toMatch(/no helpers are alerted.*staff/i);
    expect(statusText('responding', null, 'lost')).toMatch(/responding/i);
  });
  it('only claims helpers were alerted when they were', () => {
    expect(statusText('open', true)).toMatch(/helpers have been alerted/i);
    expect(statusText('open', null)).toMatch(/We are alerting/);
    expect(statusText('open', undefined)).not.toMatch(/have been alerted/);
  });
  it('says plainly when nobody was reached and points at staff and resources', () => {
    const t = statusText('open', false);
    expect(t).toMatch(/could not reach a nearby helper/i);
    expect(t).toMatch(/staff have been notified/i);
    expect(t).toMatch(/nearest help/i);
    expect(t).not.toMatch(/have been alerted/);
  });
  it('responding and attended are unchanged', () => {
    expect(statusText('responding', false)).toBe('A helper is responding.');
    expect(statusText('attended', false)).toMatch(/^Attended/);
  });
});

describe('noResourcesText', () => {
  it('for a lost animal never claims a helper was tried, whatever helpersReached says', () => {
    for (const h of [true, false, null, undefined] as const) {
      const text = noResourcesText(h, 'lost');
      expect(text).toMatch(/No helpers are alerted for a lost animal.*staff have been notified/);
      expect(text).not.toMatch(/could be reached|still alerting/);
    }
    expect(noResourcesText(false, 'injured')).toMatch(/No helper could be reached/);
    expect(noResourcesText(undefined, 'injured')).toMatch(/still alerting/);
  });
  it('is honest in all three states', () => {
    expect(noResourcesText(true)).toMatch(/Helpers have been alerted/);
    expect(noResourcesText(false)).toMatch(/No helper could be reached.*staff have been notified/);
    expect(noResourcesText(null)).toMatch(/still alerting/);
    expect(noResourcesText(false)).not.toMatch(/still being alerted/);
  });
});

describe('reporterIp', () => {
  it('prefers platform headers and never the client-controlled first x-forwarded-for entry', () => {
    expect(reporterIp(hdr({ 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '9.9.9.9, 2.2.2.2' }))).toBe('1.1.1.1');
    expect(reporterIp(hdr({ 'x-real-ip': '3.3.3.3' }))).toBe('3.3.3.3');
    expect(reporterIp(hdr({ 'x-forwarded-for': '9.9.9.9, 2.2.2.2' }))).toBe('2.2.2.2');
    expect(reporterIp(hdr({}))).toBeUndefined();
  });
});

describe('trackForwardHeaders', () => {
  it('forwards only with both an ip and a secret', () => {
    expect(trackForwardHeaders('1.1.1.1', 's')).toEqual({ 'x-reporter-ip': '1.1.1.1', 'x-track-secret': 's' });
    expect(trackForwardHeaders('1.1.1.1', undefined)).toEqual({});
    expect(trackForwardHeaders(undefined, 's')).toEqual({});
  });
});
