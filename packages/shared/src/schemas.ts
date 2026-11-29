import { z } from 'zod';
import { NEED_TYPES } from './types.ts';

export const createBlipInputSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  animalType: z.string().min(1).max(60),
  need: z.enum(NEED_TYPES),
  description: z.string().max(1000),
  contactPhone: z.string().max(30).optional(),
  photoPaths: z.array(z.string()).min(1).max(5),
  idempotencyKey: z.string().uuid(),
});

export type CreateBlipInput = z.infer<typeof createBlipInputSchema>;
