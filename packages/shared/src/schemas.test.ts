import { describe, it, expect } from 'vitest';
import { createBlipInputSchema } from './schemas';
import { DEFAULT_ALERT_RADIUS_M } from './constants';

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

describe('constants', () => {
  it('DEFAULT_ALERT_RADIUS_M equals 3000', () => {
    expect(DEFAULT_ALERT_RADIUS_M).toBe(3000);
  });
});
