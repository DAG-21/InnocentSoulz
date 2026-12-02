import { describe, it, expect } from 'vitest';
import { createBlipInputSchema } from './schemas';
import { DEFAULT_ALERT_RADIUS_M, LIVE_HELPER_TTL_MINUTES } from './constants';

const valid = {
  lat: 12.97,
  lng: 77.59,
  animalType: 'dog',
  need: 'injured',
  description: 'Hit by a vehicle near the bus stop',
  photoPaths: ['a.jpg'],
  idempotencyKey: '123e4567-e89b-42d3-a456-426614174000',
};

describe('createBlipInputSchema', () => {
  it('accepts a valid blip', () => {
    expect(createBlipInputSchema.safeParse(valid).success).toBe(true);
  });
  it('rejects lat 91', () => {
    expect(createBlipInputSchema.safeParse({ ...valid, lat: 91 }).success).toBe(false);
  });
  it('rejects lng -181', () => {
    expect(createBlipInputSchema.safeParse({ ...valid, lng: -181 }).success).toBe(false);
  });
  it('rejects zero photos', () => {
    expect(createBlipInputSchema.safeParse({ ...valid, photoPaths: [] }).success).toBe(false);
  });
  it('rejects six photos', () => {
    const photoPaths = ['1', '2', '3', '4', '5', '6'].map((n) => `${n}.jpg`);
    expect(createBlipInputSchema.safeParse({ ...valid, photoPaths }).success).toBe(false);
  });
  it('rejects an empty animalType', () => {
    expect(createBlipInputSchema.safeParse({ ...valid, animalType: '' }).success).toBe(false);
  });
  it('rejects an over-long animalType and contactPhone, accepts the limits', () => {
    expect(createBlipInputSchema.safeParse({ ...valid, animalType: 'a'.repeat(61) }).success).toBe(false);
    expect(createBlipInputSchema.safeParse({ ...valid, animalType: 'a'.repeat(60) }).success).toBe(true);
    expect(createBlipInputSchema.safeParse({ ...valid, contactPhone: '1'.repeat(31) }).success).toBe(false);
    expect(createBlipInputSchema.safeParse({ ...valid, contactPhone: '1'.repeat(30) }).success).toBe(true);
  });
  it('rejects a non-uuid idempotencyKey', () => {
    expect(createBlipInputSchema.safeParse({ ...valid, idempotencyKey: 'nope' }).success).toBe(false);
  });
});

describe('createBlipInputSchema map-first fields', () => {
  it('accepts a minimal payload and defaults animalCount to 1', () => {
    const r = createBlipInputSchema.safeParse(valid);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.animalCount).toBe(1);
  });
  it('accepts lost and all the new fields', () => {
    const r = createBlipInputSchema.safeParse({
      ...valid, need: 'lost', urgent: true, animalCount: 3, condition: ['conscious', 'can_move'],
      landmark: 'Near the tea stall', reporterName: 'Asha', stillThere: true, canStay: false,
    });
    expect(r.success).toBe(true);
  });
  it('rejects an unknown condition', () => {
    expect(createBlipInputSchema.safeParse({ ...valid, condition: ['flying'] }).success).toBe(false);
  });
  it('rejects animalCount 0 and 100', () => {
    expect(createBlipInputSchema.safeParse({ ...valid, animalCount: 0 }).success).toBe(false);
    expect(createBlipInputSchema.safeParse({ ...valid, animalCount: 100 }).success).toBe(false);
  });
  it('rejects over-long landmark and reporterName', () => {
    expect(createBlipInputSchema.safeParse({ ...valid, landmark: 'a'.repeat(201) }).success).toBe(false);
    expect(createBlipInputSchema.safeParse({ ...valid, reporterName: 'a'.repeat(81) }).success).toBe(false);
  });
});

describe('constants', () => {
  it('DEFAULT_ALERT_RADIUS_M equals 3000', () => {
    expect(DEFAULT_ALERT_RADIUS_M).toBe(3000);
  });
  it('LIVE_HELPER_TTL_MINUTES equals 15 (matches interval in migration 0014)', () => {
    expect(LIVE_HELPER_TTL_MINUTES).toBe(15);
  });
});
