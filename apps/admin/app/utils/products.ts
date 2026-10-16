import { problemCode } from './problem';
import { characterCount } from './product-config';

export const MAX_PRODUCT_NAME_LENGTH = 100;
/** ADR-0018: kept for the tickets still in triage, which have no product (`TRI-1`); no product may take it. */
export const RESERVED_PREFIX = 'TRI';
const PREFIX = /^[A-Z]{2,5}$/;

export type CleanedName = { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: 'EMPTY' | 'TOO_LONG' };
export type CleanedPrefix = { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: 'EMPTY' | 'FORMAT' | 'RESERVED' };

/** The name of a new product as typed: trimmed and in NFC, as the API keeps it, 1 to 100 characters (code points, as the API counts them). */
export function cleanProductName(text: string): CleanedName {
  const value = text.trim().normalize('NFC');
  if (value === '') return { ok: false, reason: 'EMPTY' };
  return characterCount(value) > MAX_PRODUCT_NAME_LENGTH ? { ok: false, reason: 'TOO_LONG' } : { ok: true, value };
}

/**
 * The prefix of a new product as typed (ADR-0018): 2 to 5 letters from A to Z, never `TRI`. The API keeps only uppercase, so what is typed is raised first. Whether another product of the
 * organization already has it is the API's to say (409 `PRODUCT_PREFIX_TAKEN`).
 */
export function cleanPrefix(text: string): CleanedPrefix {
  const value = text.trim().toUpperCase();
  if (value === '') return { ok: false, reason: 'EMPTY' };
  if (!PREFIX.test(value)) return { ok: false, reason: 'FORMAT' };
  return value === RESERVED_PREFIX ? { ok: false, reason: 'RESERVED' } : { ok: true, value };
}

/**
 * ADR-0058 §8: the zone the form starts on, the browser's own (an IANA zone such as `America/Santiago`); empty when the browser does not say, so the administrator
 * chooses one.
 */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  } catch {
    return '';
  }
}

/** The IANA zones the browser knows, in its order, with `current` first when the list does not have it (the form never starts on a zone it cannot show). */
export function timeZoneChoices(current: string): string[] {
  const known = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return current === '' || known.includes(current) ? [...known] : [current, ...known];
}

export interface NewProduct {
  readonly name: string;
  readonly prefix: string;
  /** ADR-0058 §8: the IANA zone of the product's SLA calendar. Whether it is a zone the API knows is the API's to say. */
  readonly timeZone: string;
  /** ADR-0030 §4: whether the creator becomes PRODUCT_ADMIN of the product and a member of its seeded help desk. */
  readonly ownerMembership: boolean;
}

/** The fields of the form that the API can name in an INVALID_PRODUCT_DATA refusal. */
export type ProductField = 'name' | 'prefix' | 'timeZone';

export type CreatedProduct = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly code: string; readonly field?: ProductField };

const PRODUCT_FIELDS: ReadonlySet<string> = new Set<ProductField>(['name', 'prefix', 'timeZone']);
/**
 * The field an INVALID_PRODUCT_DATA refusal names: the `field` member of the problem (ADR-0014), which the BFF forwards as it is. Only a field of this form counts;
 * a member that names another one names no field. An answer without the member (an API older than it) is read from its `detail`, a fixed sentence per field
 * (`Invalid product data: timeZone`): only that exact sentence counts.
 */
const INVALID_FIELD = /^Invalid product data: (name|prefix|timeZone)$/;
function invalidFieldOf(error: unknown): ProductField | undefined {
  const body = (error as { data?: { data?: { detail?: unknown; field?: unknown }; detail?: unknown; field?: unknown } } | undefined)?.data;
  const problem = body?.data ?? body;
  if (problem?.field !== undefined) return typeof problem.field === 'string' && PRODUCT_FIELDS.has(problem.field) ? (problem.field as ProductField) : undefined;
  const match = typeof problem?.detail === 'string' ? INVALID_FIELD.exec(problem.detail) : null;
  return (match?.[1] as ProductField | undefined) ?? undefined;
}

/** Creates a product through the BFF. An answer without an id is not a success the panel can act on (there is nowhere to go), so it is reported as a failure to tell. */
export async function createProduct(api: (url: string, options: { method: string; body: unknown }) => Promise<unknown>, input: NewProduct): Promise<CreatedProduct> {
  try {
    const created = (await api('/api/products', { method: 'POST', body: input })) as { id?: unknown } | undefined;
    return typeof created?.id === 'string' ? { ok: true, id: created.id } : { ok: false, code: 'UNKNOWN' };
  } catch (error) {
    const code = problemCode(error);
    const field = code === 'INVALID_PRODUCT_DATA' ? invalidFieldOf(error) : undefined;
    return field === undefined ? { ok: false, code } : { ok: false, code, field };
  }
}

/**
 * The field of the form a refusal of the API belongs to, so it is said next to it: a taken prefix, or the field an INVALID_PRODUCT_DATA refusal named. Any other
 * refusal, and one that names no field of this form, is said for the form as a whole.
 */
export const productFieldOf = (code: string, field?: ProductField): ProductField | undefined => {
  if (code === 'PRODUCT_PREFIX_TAKEN') return 'prefix';
  return code === 'INVALID_PRODUCT_DATA' ? field : undefined;
};
