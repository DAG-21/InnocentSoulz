import { describe, expect, it } from 'vitest';
import { createBlipInputSchema } from 'shared';
import { animalTypeValue, buildPhotoName, buildRequestBody, urgentAllowed, validateReport, type ReportDraft } from './payload';

const key = '3f2b8c1e-9d4a-4f6b-8a1c-2e5d7b9f0a11';
const blob = (n: string) => new Blob([n], { type: 'image/jpeg' });
const draft = (over: Partial<ReportDraft> = {}): ReportDraft => ({
  lat: 19.076,
  lng: 72.8777,
  animalType: ' Dog ',
  need: 'injured',
  description: 'limping',
  contactPhone: '',
  urgent: false,
  animalCount: 1,
  condition: [],
  landmark: '',
  reporterName: '',
  stillThere: null,
  canStay: null,
  photos: [
    { kind: 'animal', blob: blob('a') },
    { kind: 'surroundings', blob: blob('s') },
    { kind: 'animal', blob: blob('a2') },
  ],
  idempotencyKey: key,
  ...over,
});

describe('buildPhotoName', () => {
  it('numbers photos per kind', () => {
    expect(buildPhotoName('animal', 1)).toBe('animal-1.jpg');
    expect(buildPhotoName('surroundings', 2)).toBe('surroundings-2.jpg');
  });
});

describe('buildRequestBody', () => {
  it('produces a payload matching the schema plus the turnstile token, with file parts named by photoPaths', () => {
    const body = buildRequestBody(draft(), 'tok');
    const payload = JSON.parse(body.get('payload') as string);
    expect(payload.turnstileToken).toBe('tok');
    expect(payload.photoPaths).toEqual(['animal-1.jpg', 'surroundings-1.jpg', 'animal-2.jpg']);
    expect(createBlipInputSchema.safeParse(payload).success).toBe(true);
    for (const name of payload.photoPaths) expect(body.get(name)).toBeInstanceOf(Blob);
    expect(payload.animalType).toBe('Dog');
    expect(payload.contactPhone).toBeUndefined();
    expect(payload.idempotencyKey).toBe(key);
  });
  it('includes a trimmed contact phone when given', () => {
    const payload = JSON.parse(buildRequestBody(draft({ contactPhone: ' +91 98 ' }), 't').get('payload') as string);
    expect(payload.contactPhone).toBe('+91 98');
  });
});

describe('new report fields', () => {
  const parse = (d: ReportDraft) => JSON.parse(buildRequestBody(d, 't').get('payload') as string);
  it('a minimal valid form (kind, animal, location, two photos) builds a valid payload with no optional keys', () => {
    const minimal = draft({ photos: [{ kind: 'animal', blob: blob('a') }, { kind: 'surroundings', blob: blob('s') }] });
    const payload = parse(minimal);
    expect(createBlipInputSchema.safeParse(payload).success).toBe(true);
    for (const k of ['urgent', 'condition', 'landmark', 'reporterName', 'stillThere', 'canStay', 'contactPhone'])
      expect(payload).not.toHaveProperty(k);
    expect(payload.animalCount).toBe(1);
    expect(validateReport(minimal)).toEqual({});
  });
  it('includes every new field when filled, trimmed, and passes the shared schema', () => {
    const payload = parse(
      draft({
        urgent: true,
        animalCount: 3,
        condition: ['conscious', 'can_move'],
        landmark: '  Next to the bus stop ',
        reporterName: ' Asha ',
        stillThere: true,
        canStay: false,
      }),
    );
    expect(payload).toMatchObject({
      urgent: true,
      animalCount: 3,
      condition: ['conscious', 'can_move'],
      landmark: 'Next to the bus stop',
      reporterName: 'Asha',
      stillThere: true,
      canStay: false,
    });
    expect(createBlipInputSchema.safeParse(payload).success).toBe(true);
  });
  it('never sends urgent for a lost animal', () => {
    expect(parse(draft({ need: 'lost', urgent: true }))).not.toHaveProperty('urgent');
  });
  it('urgent is only allowed when the kind is not lost', () => {
    expect(urgentAllowed('lost')).toBe(false);
    expect(urgentAllowed('injured')).toBe(true);
  });
  it('animalTypeValue maps the animal buttons to labels and uses the typed text for other', () => {
    expect(animalTypeValue('dog', '')).toBe('Dog');
    expect(animalTypeValue('other', ' Monkey ')).toBe('Monkey');
    expect(animalTypeValue('other', '')).toBe('Other');
    expect(animalTypeValue('', '')).toBe('');
  });
});

describe('validateReport', () => {
  it('accepts a complete draft', () => expect(validateReport(draft())).toEqual({}));
  it('requires an animal photo', () =>
    expect(validateReport(draft({ photos: [{ kind: 'surroundings', blob: blob('s') }] })).photos).toMatch(/animal/i));
  it('requires a surroundings photo', () =>
    expect(validateReport(draft({ photos: [{ kind: 'animal', blob: blob('a') }] })).photos).toMatch(/surroundings/i));
  it('rejects more than 5 photos', () => {
    const photos = Array.from({ length: 6 }, (_, i) => ({ kind: i % 2 ? 'animal' : 'surroundings', blob: blob('x') })) as ReportDraft['photos'];
    expect(validateReport(draft({ photos })).photos).toMatch(/5/);
  });
  it('requires an animal type', () => expect(validateReport(draft({ animalType: '  ' })).animalType).toBeTruthy());
  it('limits the description to 1000 characters', () =>
    expect(validateReport(draft({ description: 'x'.repeat(1001) })).description).toBeTruthy());
});
