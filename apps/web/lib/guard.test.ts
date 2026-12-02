import { describe, expect, it } from 'vitest';
import { canSubmit, type SubmitState } from './guard';

const ok: SubmitState = { camera: 'ready', gps: 'ready', hasLocation: true, hasToken: true, sending: false };

describe('canSubmit', () => {
  it('allows a fully ready form', () => expect(canSubmit(ok)).toBe(true));
  it('allows a camera that was never opened (photos are checked separately)', () =>
    expect(canSubmit({ ...ok, camera: 'idle' })).toBe(true));
  it.each(['starting', 'denied', 'unavailable'] as const)('blocks when the camera is %s', (camera) =>
    expect(canSubmit({ ...ok, camera })).toBe(false));
  it.each(['starting', 'denied', 'unavailable'] as const)('blocks when location is %s', (gps) =>
    expect(canSubmit({ ...ok, gps })).toBe(false));
  it('blocks without a location fix', () => expect(canSubmit({ ...ok, hasLocation: false })).toBe(false));
  it('blocks without a Turnstile token', () => expect(canSubmit({ ...ok, hasToken: false })).toBe(false));
  it('blocks while sending', () => expect(canSubmit({ ...ok, sending: true })).toBe(false));
});
