export const HELPER_TYPES = ['volunteer', 'clinic', 'doctor', 'ambulance', 'ngo'] as const;
export type HelperType = (typeof HELPER_TYPES)[number];

export const NEED_TYPES = ['injured', 'sick', 'trapped', 'abandoned', 'other', 'lost'] as const;
export type NeedType = (typeof NEED_TYPES)[number];

export const ANIMAL_TYPES = ['dog', 'cat', 'cow', 'bird', 'other'] as const;
export type AnimalType = (typeof ANIMAL_TYPES)[number];

export const CONDITIONS = ['conscious', 'can_move', 'aggressive_or_scared'] as const;
export type Condition = (typeof CONDITIONS)[number];

export const BLIP_STATUSES = ['open', 'responding', 'attended'] as const;
export type BlipStatus = (typeof BLIP_STATUSES)[number];

export interface Blip {
  id: string;
  lat: number;
  lng: number;
  animalType: string;
  need: NeedType;
  description: string;
  contactPhone?: string;
  photoPaths: string[];
  status: BlipStatus;
  createdAt: string;
  urgent?: boolean;
  animalCount?: number;
  condition?: Condition[];
  landmark?: string;
}
