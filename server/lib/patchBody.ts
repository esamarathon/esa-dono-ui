import { httpError } from './httpError.js';

/**
 * PATCH body parsing (#549): a partial write where only the fields present in the
 * body change, so a body like `{ "is_active": false }` can never clear or reset a
 * field the caller did not send (the PUT routes take the full desired state and
 * some coerce omitted fields to null/false/true).
 *
 * Every known field is type-checked here (a bad type is a 400, never a Prisma
 * 500), unknown fields are rejected so a typo cannot silently do nothing, and an
 * empty body is a 400 rather than a no-op. Value rules — ranges, trimming,
 * derived fields — stay with the service the patch is handed to.
 */
export type FieldParser = (value: unknown, field: string) => unknown;

export const patchString: FieldParser = (value, field) => {
  if (typeof value !== 'string') throw httpError(400, `${field} must be a string`);
  return value;
};

/** String or null; an empty string clears the column, like the PUT routes' `|| null`. */
export const patchTextOrNull: FieldParser = (value, field) => {
  if (value !== null && typeof value !== 'string')
    throw httpError(400, `${field} must be a string or null`);
  return (value as string) || null;
};

export const patchBool: FieldParser = (value, field) => {
  if (typeof value !== 'boolean') throw httpError(400, `${field} must be a boolean`);
  return value;
};

/** Non-negative safe integer or null; stricter minimums stay with the service. */
export const patchIntOrNull: FieldParser = (value, field) => {
  if (value !== null && (!Number.isSafeInteger(value) || (value as number) < 0))
    throw httpError(400, `${field} must be a non-negative integer or null`);
  return value;
};

export const patchInt: FieldParser = (value, field) => {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw httpError(400, `${field} must be a non-negative integer`);
  return value;
};

/** ISO date-time or null (null clears, e.g. a poll's `ends_at`). */
export const patchDateOrNull: FieldParser = (value, field) => {
  if (value === null) return null;
  const date = typeof value === 'string' ? new Date(value) : new Date(NaN);
  if (Number.isNaN(date.getTime()))
    throw httpError(400, `${field} must be a date-time string or null`);
  return date;
};

/** Passed through for the service to validate deeply (e.g. `variants`, `option_sets`). */
export const patchAny: FieldParser = (value) => value;

export function parsePatch<T>(body: unknown, fields: Record<string, FieldParser>): T {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw httpError(400, 'PATCH body must be a JSON object');
  const input = body as Record<string, unknown>;
  const unknownFields = Object.keys(input).filter((key) => !(key in fields));
  if (unknownFields.length)
    throw httpError(400, `Unknown PATCH field(s): ${unknownFields.join(', ')}`);
  const data: Record<string, unknown> = {};
  for (const [key, parse] of Object.entries(fields)) {
    if (input[key] !== undefined) data[key] = parse(input[key], key);
  }
  if (!Object.keys(data).length) throw httpError(400, 'Provide at least one field to change');
  return data as T;
}
