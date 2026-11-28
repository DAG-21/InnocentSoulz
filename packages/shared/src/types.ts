export const HELPER_TYPES = ['volunteer', 'clinic', 'doctor', 'ambulance', 'ngo'] as const;
export type HelperType = (typeof HELPER_TYPES)[number];

export const NEED_TYPES = ['injured', 'sick', 'trapped', 'abandoned', 'other'] as const;
export type NeedType = (typeof NEED_TYPES)[number];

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
}
