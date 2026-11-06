/**
 * The opaque reference of a refused sign-in (proposal 3, option A): what the person can quote so whoever runs the installation finds the BFF's log line, while the page never says
 * why the sign-in was refused. 8 characters of Crockford's base32 alphabet (no I, L, O or U, so it reads aloud and copies by hand without mix-ups): 40 random bits, drawn by
 * the BFF (`server/utils/login-reference.ts`), never derived from anything. It travels in the query of the login page (`reference=`), and the page shows only a value of
 * exactly this shape.
 */
export const LOGIN_REFERENCE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const LOGIN_REFERENCE_LENGTH = 8;
const LOGIN_REFERENCE = /^[0-9A-HJKMNP-TV-Z]{8}$/;

/** The reference a query parameter holds, or `undefined` for anything that is not exactly one (another length, lower case, a look-alike letter, markup, an array). */
export const loginReferenceOf = (value: unknown): string | undefined => (typeof value === 'string' && LOGIN_REFERENCE.test(value) ? value : undefined);

/** How the page writes it: two groups of four, «K7Q2-9FD4». */
export const displayedLoginReference = (reference: string): string => `${reference.slice(0, 4)}-${reference.slice(4)}`;
