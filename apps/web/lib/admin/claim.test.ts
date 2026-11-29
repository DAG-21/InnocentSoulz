import { describe, expect, it } from 'vitest';
import { isAdminClaims } from './claim';

describe('isAdminClaims', () => {
  it('is true only for app_metadata.role === "admin"', () => {
    expect(isAdminClaims({ role: 'admin' })).toBe(true);
  });
  it('is false for everything else, including user-editable metadata lookalikes', () => {
    expect(isAdminClaims(undefined)).toBe(false);
    expect(isAdminClaims(null)).toBe(false);
    expect(isAdminClaims({})).toBe(false);
    expect(isAdminClaims({ role: 'Admin' })).toBe(false);
    expect(isAdminClaims({ role: ['admin'] })).toBe(false);
    expect(isAdminClaims({ role: 'authenticated' })).toBe(false);
    expect(isAdminClaims({ roles: ['admin'] })).toBe(false);
    expect(isAdminClaims('admin')).toBe(false);
  });
});
