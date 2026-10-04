/** Mongo server error code for a unique index violation. */
const DUPLICATE_KEY = 11000;

export const isDuplicateKey = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === DUPLICATE_KEY;

/**
 * A duplicate key on exactly one unique index, named by ALL its fields and no other (`_id` for the aggregate identity;
 * `'productId', 'number'` for a compound index, in any order).
 * Without `keyPattern` the index cannot be told, so the answer is no: callers then treat it as a fault.
 */
export const isDuplicateKeyOn = (error: unknown, ...indexFields: [string, ...string[]]): boolean => {
  if (!isDuplicateKey(error)) return false;
  const { keyPattern } = error as { keyPattern?: unknown };
  if (typeof keyPattern !== 'object' || keyPattern === null) return false;
  // Sets, not lists: a field named twice is still one field, so a repeated name cannot stand in for a second one.
  const wanted = new Set<string>(indexFields);
  const fields = Object.keys(keyPattern);
  return fields.length === wanted.size && fields.every((field) => wanted.has(field));
};

/** BadValue, TypeMismatch, DocumentValidationFailure, BSONObjectTooLarge. */
const PERMANENT_WRITE_CODES: ReadonlySet<number> = new Set([2, 14, 121, 10334]);
const PERMANENT_ERROR_NAMES: ReadonlySet<string> = new Set(['CastError', 'ValidationError']);

/**
 * A write the server (or Mongoose) will reject on every attempt: retrying only repeats the failure.
 * A duplicate key is NOT here (a concurrent upsert can succeed on retry) and neither are network faults.
 */
export const isPermanentWriteError = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false;
  const { code, name } = error as { code?: unknown; name?: unknown };
  return (typeof code === 'number' && PERMANENT_WRITE_CODES.has(code)) || (typeof name === 'string' && PERMANENT_ERROR_NAMES.has(name));
};
