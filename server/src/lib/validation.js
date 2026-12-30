import { z } from 'zod';
import { HttpError } from './errors.js';

export const idParam = z.coerce.number().int().positive();
export const emailSchema = z.string().trim().email().max(254).transform((value) => value.toLowerCase());
// Public fixtures must never become database identities or passwords.
const demoEmails = new Set(['admin@college.example', 'faculty@college.example', 'student@college.example']);
const demoPasswords = new Set(['AdminDemo123!', 'FacultyDemo123!', 'StudentDemo123!']);
export const isDemoEmail = value => demoEmails.has(value.trim().toLowerCase());
export const isDemoPassword = value => demoPasswords.has(value);
export const accountEmailSchema = emailSchema.refine(value => !isDemoEmail(value), 'Reserved demo address');
export const passwordSchema = z.string().min(12).max(128)
  .refine(value => !isDemoPassword(value), 'Choose a non-demo password');
export const safeText = (max) => z.string().trim().min(1).max(max);
export { z };

export function validate(schema, input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed',
    parsed.error.issues.map(({ path, message }) => ({ field: path.join('.'), message })));
  return parsed.data;
}

export function pagination(query) {
  const parsed = validate(z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25)
  }), query);
  return { ...parsed, offset: (parsed.page - 1) * parsed.limit };
}
