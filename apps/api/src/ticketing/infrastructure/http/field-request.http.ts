import type { FieldRequestFile } from '../../application/complete-field-request.js';
import type { FieldRequestClaims } from '../../application/field-request-access.js';

/** What the body of the page's form says, read by `FieldRequestBodyInterceptor`. `undefined` when it could not be read. */
export interface FieldRequestBody {
  readonly answers: Readonly<Record<string, readonly string[]>>;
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

/** The fields of the form are named `f.<key>`: whatever else a browser or an extension sends is not an answer. */
export const FIELD_NAME_PREFIX = 'f.';
const FIELD_NAME = /^f\.([A-Za-z][A-Za-z0-9_]{0,39})$/;

/** The key of the custom field an input of the form is for; `undefined` for any other name. */
export const fieldKeyOf = (name: string): string | undefined => FIELD_NAME.exec(name)?.[1];
