/** The longest destination a sign-in remembers: a panel address with its query and fragment fits easily, and the sealed state cookie stays far below the 4 KB a browser keeps. */
export const RETURN_TO_MAX_LENGTH = 2048;

/** A base that only lets the URL parser normalize a path: an address that leaves it is not a path of the panel. */
const BASE = new URL('http://panel.invalid');
/** Controls, whitespace and backslashes: browsers strip or reinterpret them, which is how a path turns into another host. */
const unsafe = (value: string): boolean =>
  [...value].some((char) => {
    const code = char.charCodeAt(0);
    return char === '\\' || code <= 0x20 || code === 0x7f;
  });
/** Pages a sign-in must never land on: the login page itself (a loop), the BFF and the callback of the code flow. */
const REFUSED = ['/login', '/api', '/auth'];
/** Enough rounds to see through any encoding a browser would undo; a value still encoded after them is refused. */
const DECODE_ROUNDS = 3;

/** T19: whether a path is the login page, as the refusal below reads it: in any letter case, with or without a trailing slash. */
export const isLoginPath = (path: string): boolean => {
  const lower = path.toLowerCase();
  return lower === '/login' || lower === '/login/';
};

/**
 * T19: a URL read against a base, or undefined when it does not parse. `new URL` in a `try` rather than `URL.canParse`, which browsers before Chrome 120, Firefox 115 and
 * Safari 17 lack: this module also runs in the panel, where a throw would stop the redirect to the login page.
 */
export function parsedUrl(value: string, base: string | URL): URL | undefined {
  try {
    return new URL(value, base);
  } catch {
    return undefined;
  }
}

const refusedPath = (path: string): boolean => {
  if (path.startsWith('//') || unsafe(path)) return true;
  const lower = path.toLowerCase();
  return REFUSED.some((prefix) => lower === prefix || lower.startsWith(`${prefix}/`));
};

/** Every reading of the path a browser or a router could make: as written and decoded, round after round. Undefined when it does not decode. */
function readingsOf(path: string): readonly string[] | undefined {
  const readings = [path];
  let current = path;
  for (let round = 0; round < DECODE_ROUNDS; round += 1) {
    const decoded = decodeOnce(current);
    if (decoded === undefined) return undefined;
    if (decoded === current) return readings;
    readings.push(decoded);
    current = decoded;
  }
  // Still encoded after every round, or malformed one level deeper: refused rather than thrown, so a crafted link gets the plain login page and not a 500.
  return decodeOnce(current) === current ? readings : undefined;
}

/** One `decodeURIComponent`, or undefined when the value does not decode. */
function decodeOnce(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

/**
 * T18: where a sign-in sends the agent back to, only when it is a page of this panel: a relative path that starts with one `/` (never `//` or `/\`), without a scheme, controls,
 * whitespace or backslashes, at most `RETURN_TO_MAX_LENGTH` long, and neither the login page, the BFF (`/api`) nor the code-flow callback (`/auth`), checked again on the normalized
 * path and on every decoding of it. Answers the normalized path, query and fragment; anything else is `undefined`, and the caller lands on `/` (no open redirect).
 */
export function safeReturnTo(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > RETURN_TO_MAX_LENGTH) return undefined;
  if (!raw.startsWith('/') || raw.startsWith('//') || unsafe(raw)) return undefined;
  const url = parsedUrl(raw, BASE);
  if (url === undefined || url.origin !== BASE.origin) return undefined;
  const readings = readingsOf(url.pathname);
  if (readings === undefined || readings.some(refusedPath)) return undefined;
  const normalized = `${url.pathname}${url.search}${url.hash}`;
  return normalized.length > RETURN_TO_MAX_LENGTH || normalized.startsWith('//') ? undefined : normalized;
}

/**
 * T18: the login page an anonymous navigation is sent to, naming the page it asked for when that is a safe destination other than the root. A server redirect never sees the
 * fragment; the browser keeps it on the login page, which adds it back (app/utils/login-destination.ts).
 */
export function loginPageFor(destination: unknown): string {
  const returnTo = safeReturnTo(destination);
  return returnTo === undefined || returnTo === '/' ? '/login' : `/login?${new URLSearchParams({ returnTo }).toString()}`;
}
