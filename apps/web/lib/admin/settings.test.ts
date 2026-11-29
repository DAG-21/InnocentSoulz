import { describe, expect, it } from 'vitest';
import { validateSettings } from './settings';

describe('validateSettings', () => {
  it('accepts integers in range', () => {
    expect(validateSettings({ alert_radius_m: '5000', duplicate_radius_m: '0' })).toEqual({
      ok: true,
      values: { alert_radius_m: 5000, duplicate_radius_m: 0 },
    });
  });
  it('accepts the boundaries', () => {
    expect(validateSettings({ alert_radius_m: '100', duplicate_radius_m: '1000' }).ok).toBe(true);
    expect(validateSettings({ alert_radius_m: '50000', duplicate_radius_m: '1' }).ok).toBe(true);
  });
  it('rejects out-of-range values', () => {
    const r = validateSettings({ alert_radius_m: '99', duplicate_radius_m: '1001' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['alert_radius_m', 'duplicate_radius_m']);
    expect(validateSettings({ alert_radius_m: '50001', duplicate_radius_m: '5' }).ok).toBe(false);
  });
  it('rejects non-integers, blanks, exponents and missing values', () => {
    for (const bad of ['', ' ', '1.5', '1e3', '-5', 'abc', '0x10', '3000abc', null, undefined]) {
      expect(validateSettings({ alert_radius_m: bad as never, duplicate_radius_m: '50' }).ok).toBe(false);
    }
  });
  it('trims surrounding whitespace', () => {
    expect(validateSettings({ alert_radius_m: ' 3000 ', duplicate_radius_m: '50' }).ok).toBe(true);
  });
});
