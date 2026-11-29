import { z } from 'zod';
import { HELPER_TYPES } from 'shared';

const name = z.string().trim().min(1, 'Enter your name').max(100, 'Name is too long');
const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number');
const services = z.array(z.string().trim().min(1).max(60)).max(20, 'Add at most 20 services');
const hours = z.string().trim().max(200, 'Hours are too long');
const location = z.object(
  { lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) },
  { required_error: 'Set your base location to continue', invalid_type_error: 'Set your base location to continue' },
);

export const profileFieldsSchema = z.object({ name, phone, services, hours });

export const signupSchema = profileFieldsSchema.extend({
  type: z.enum(HELPER_TYPES, { errorMap: () => ({ message: 'Choose what kind of helper you are' }) }),
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  location,
});

/** Details-only form for a signed-in account that has no helpers row yet. */
export const completeProfileSchema = signupSchema.omit({ email: true, password: true });

export type SignupInput = z.infer<typeof signupSchema>;
export type ProfileFields = z.infer<typeof profileFieldsSchema>;

/** First error message per field, for inline display. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '_');
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}
