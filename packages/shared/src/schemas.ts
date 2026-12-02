import { z } from 'zod';
import { CONDITIONS, NEED_TYPES } from './types.ts';

export const createBlipInputSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  animalType: z.string().min(1).max(60),
  need: z.enum(NEED_TYPES),
  description: z.string().max(1000),
  contactPhone: z.string().max(30).optional(),
  photoPaths: z.array(z.string()).min(1).max(5),
  idempotencyKey: z.string().uuid(),
  urgent: z.boolean().optional(),
  animalCount: z.number().int().min(1).max(99).default(1),
  condition: z.array(z.enum(CONDITIONS)).optional(),
  landmark: z.string().max(200).optional(),
  reporterName: z.string().max(80).optional(),
  stillThere: z.boolean().optional(),
  canStay: z.boolean().optional(),
});

export type CreateBlipInput = z.infer<typeof createBlipInputSchema>;
