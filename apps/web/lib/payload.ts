import type { AnimalType, Condition, NeedType } from 'shared';

export type PhotoKind = 'animal' | 'surroundings';
export interface DraftPhoto {
  kind: PhotoKind;
  blob: Blob;
}
export interface ReportDraft {
  lat: number;
  lng: number;
  animalType: string;
  need: NeedType;
  description: string;
  contactPhone: string;
  urgent: boolean;
  animalCount: number;
  condition: Condition[];
  landmark: string;
  reporterName: string;
  /** null = not answered (the optional toggles start unanswered and are then omitted). */
  stillThere: boolean | null;
  canStay: boolean | null;
  photos: DraftPhoto[];
  idempotencyKey: string;
}

export const MAX_PHOTOS = 5;
export const MAX_DESCRIPTION = 1000;

export const ANIMAL_LABELS: Record<AnimalType, string> = {
  dog: 'Dog',
  cat: 'Cat',
  cow: 'Cow',
  bird: 'Bird',
  other: 'Other',
};

/** The urgent switch does not apply to lost animals (they are never urgent alerts). */
export const urgentAllowed = (need: NeedType) => need !== 'lost';

/** Value sent as `animalType`: the button label, or the free text typed under "Other" (falls back to "Other"). */
export function animalTypeValue(animal: AnimalType | '', otherText: string): string {
  if (!animal) return '';
  if (animal === 'other') return otherText.trim() || ANIMAL_LABELS.other;
  return ANIMAL_LABELS[animal];
}

export const buildPhotoName = (kind: PhotoKind, n: number) => `${kind}-${n}.jpg`;

function named(photos: DraftPhoto[]) {
  const counts: Record<PhotoKind, number> = { animal: 0, surroundings: 0 };
  return photos.map((p) => ({ ...p, name: buildPhotoName(p.kind, ++counts[p.kind]) }));
}

/** Multipart body for POST /create-blip: `payload` JSON plus one file part per photo. */
export function buildRequestBody(draft: ReportDraft, turnstileToken: string): FormData {
  const photos = named(draft.photos);
  const phone = draft.contactPhone.trim();
  const landmark = draft.landmark.trim();
  const name = draft.reporterName.trim();
  const payload = {
    lat: draft.lat,
    lng: draft.lng,
    animalType: draft.animalType.trim(),
    need: draft.need,
    description: draft.description,
    ...(phone ? { contactPhone: phone } : {}),
    ...(draft.urgent && urgentAllowed(draft.need) ? { urgent: true } : {}),
    animalCount: draft.animalCount,
    ...(draft.condition.length ? { condition: draft.condition } : {}),
    ...(landmark ? { landmark } : {}),
    ...(name ? { reporterName: name } : {}),
    ...(draft.stillThere !== null ? { stillThere: draft.stillThere } : {}),
    ...(draft.canStay !== null ? { canStay: draft.canStay } : {}),
    photoPaths: photos.map((p) => p.name),
    idempotencyKey: draft.idempotencyKey,
    turnstileToken,
  };
  const body = new FormData();
  body.set('payload', JSON.stringify(payload));
  for (const p of photos) body.set(p.name, p.blob, p.name);
  return body;
}

export interface ReportErrors {
  animalType?: string;
  description?: string;
  photos?: string;
}

export function validateReport(draft: ReportDraft): ReportErrors {
  const errors: ReportErrors = {};
  if (!draft.animalType.trim()) errors.animalType = 'Tell us what kind of animal it is.';
  if (draft.description.length > MAX_DESCRIPTION)
    errors.description = `Please keep the description under ${MAX_DESCRIPTION} characters.`;
  if (draft.photos.length > MAX_PHOTOS) errors.photos = `You can send at most ${MAX_PHOTOS} photos.`;
  else if (!draft.photos.some((p) => p.kind === 'animal')) errors.photos = 'Take at least one photo of the animal.';
  else if (!draft.photos.some((p) => p.kind === 'surroundings'))
    errors.photos = 'Take at least one photo of the surroundings.';
  return errors;
}
