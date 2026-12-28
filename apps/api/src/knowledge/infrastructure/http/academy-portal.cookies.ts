/**
 * The cookies of a portal (ADR-0176 §4, §5). `__Host-`: the browser takes them only from https, for this host alone and with no `Domain`, so another site of the same company neither reads nor writes
 * them. No script reads them. `Lax`: the browser sends them when it comes back from the product, and never with what another site posts.
 */
export const VISIT_COOKIE = '__Host-tasuke-visit';
export const SESSION_COOKIE = '__Host-tasuke-session';
const ATTRIBUTES = 'Path=/; Secure; HttpOnly; SameSite=Lax';

export const cookieUntil = (name: string, value: string, expiresAt: Date): string => `${name}=${value}; ${ATTRIBUTES}; Expires=${expiresAt.toUTCString()}`;
export const noCookie = (name: string): string => cookieUntil(name, '', new Date(0));

/** What a request brings in one. A name that comes twice was not written by us (`__Host-` allows one): it is as if it were not there. */
export function cookieIn(header: string | string[] | undefined, name: string): string | undefined {
  if (typeof header !== 'string') return undefined;
  const values = header.split(';').flatMap((pair) => {
    const at = pair.indexOf('=');
    return at !== -1 && pair.slice(0, at).trim() === name ? [pair.slice(at + 1).trim()] : [];
  });
  return values.length === 1 && values[0] !== '' ? values[0] : undefined;
}
