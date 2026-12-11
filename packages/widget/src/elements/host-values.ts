import { checkCustomFieldValue } from '@tasuke/sdk';
import type { ComplexAttributeConverter } from 'lit';
import { inputOf } from './custom-field-control.js';
import type { FieldInput, ShownCustomField } from './custom-field-control.js';

/**
 * ADR-0118 §7-§8: what the host page gives the elements that open requests, unsigned: values it suggests for the form (`field-values`, `setFieldValues`) and its
 * context (`context`, `setContext`). Both are plain objects by key. Anything else (invalid JSON, an array, a string) is ignored silently and never logged: the
 * values may be the customer's data.
 */
export type HostValues = Readonly<Record<string, unknown>>;

/** A plain object's own entries in a fresh object, or `undefined` for anything that is not one. */
export function hostValuesOf(value: unknown): HostValues | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  return Object.fromEntries(Object.entries(value));
}

/** The attribute as JSON: a plain object, or `undefined` (absent, invalid JSON, or not an object). */
export const hostValuesAttribute: ComplexAttributeConverter<HostValues | undefined> = {
  fromAttribute(attribute: string | null): HostValues | undefined {
    if (attribute === null) return undefined;
    try {
      return hostValuesOf(JSON.parse(attribute));
    } catch {
      return undefined;
    }
  },
};

/**
 * §7: what a control starts with when the host suggests a value for its field: only for a MANUAL or SUGGESTED field (never CONTEXT), only a value that passes the
 * field's own check (a HOST field's options are the token's, as the form brought them), else nothing.
 */
export function suggestedInputOf(field: ShownCustomField & { readonly fill?: string; readonly source?: string }, suggested: HostValues | undefined): FieldInput | undefined {
  if (suggested === undefined || !Object.hasOwn(suggested, field.key)) return undefined;
  if (field.type === 'FILE') return undefined; // ADR-0143 §12: a product does not upload files in the customer's name
  const fill = field.fill ?? 'MANUAL';
  if (fill !== 'MANUAL' && fill !== 'SUGGESTED') return undefined;
  const checked = checkCustomFieldValue(field, suggested[field.key]);
  return checked.ok ? inputOf(checked.value) : undefined;
}

/** §8 and the API's bounds: up to 20 keys of 1..100 characters; text up to 200 characters, or a finite number. The rest is dropped, as the API would drop it. */
const MAX_CONTEXT_KEYS = 20;
const MAX_CONTEXT_KEY = 100;
const MAX_CONTEXT_TEXT = 200;

/** The context the request carries: what the API can keep of what the host gave; `undefined` when nothing is left. */
export function contextOf(context: HostValues | undefined): Record<string, string | number> | undefined {
  if (context === undefined) return undefined;
  const kept: Array<[string, string | number]> = [];
  for (const [key, value] of Object.entries(context)) {
    if (kept.length === MAX_CONTEXT_KEYS) break;
    if (key.length === 0 || key.length > MAX_CONTEXT_KEY) continue;
    if ((typeof value === 'string' && [...value].length <= MAX_CONTEXT_TEXT) || (typeof value === 'number' && Number.isFinite(value))) kept.push([key, value]);
  }
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
}
