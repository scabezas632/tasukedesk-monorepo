const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The only places this provider hands a token to: a page on this machine. Parsed, never matched as text, so
 * `http://localhost@evil.example` (userinfo), `http://localhost.evil.example` and `//evil.example` are all refused.
 * Returns the parsed URL, or `undefined` for anything else (fragments are refused: a form post never carries one).
 */
export function parseLocalRedirect(value: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  const schemeOk = url.protocol === 'http:' || url.protocol === 'https:';
  const plain = url.username === '' && url.password === '' && url.hash === '' && !value.includes('#');
  return schemeOk && plain && LOCAL_HOSTS.has(url.hostname) ? url : undefined;
}
