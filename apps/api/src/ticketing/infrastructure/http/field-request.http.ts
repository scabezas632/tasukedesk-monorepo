import type { FieldRequestFile } from '../../application/complete-field-request.js';
import type { FieldRequestClaims } from '../../application/field-request-access.js';

/** What the body of the page's form says, read by `FieldRequestBodyInterceptor`. `undefined` when it could not be read. */
export interface FieldRequestBody {
  readonly answers: Readonly<Record<string, readonly string[]>>;
  /** The answers to take the place of others (ADR-0163 §8). */
  readonly replacements: Readonly<Record<string, readonly string[]>>;
  readonly files: readonly FieldRequestFile[];
}

/** What the guard and the interceptor of the page leave on the request for its controller. */
export interface FieldRequestHttpRequest {
  readonly ip?: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly params: { readonly token?: string };
  /** Absent for a token that does not verify: the page says the link is not available. */
  fieldRequestClaims?: FieldRequestClaims;
  fieldRequestBody?: FieldRequestBody;
}

/** The inputs of the form are named `f.<key>`, to fill a field or add files to it, or `r.<key>`, to replace what it has: whatever else a browser or an extension sends is not an answer. */
export const FILL_PREFIX = 'f.';
export const REPLACE_PREFIX = 'r.';
const INPUT_NAME = /^([fr])\.([A-Za-z][A-Za-z0-9_]{0,39})$/;

/** The key of the custom field an input of the form is for, and whether it replaces what the field has; `undefined` for any other name. */
export function fieldInputOf(name: string): { readonly key: string; readonly replaces: boolean } | undefined {
  const [, prefix, key] = INPUT_NAME.exec(name) ?? [];
  return key === undefined ? undefined : { key, replaces: prefix === 'r' };
}
