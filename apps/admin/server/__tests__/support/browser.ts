import { fetch, url } from '@nuxt/test-utils/e2e';
import { expect } from 'vitest';

/** A browser's cookie jar, reduced to what the BFF tests need, and the requests a signed-in browser makes. Call after `setup()` of @nuxt/test-utils in the spec that imports this. */
export class Jar {
  private readonly cookies = new Map<string, string>();
  absorb(response: Response): void {
    for (const line of response.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (value === '' || /;\s*max-age=0/i.test(line) || /expires=thu, 01 jan 1970/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
  /** A cookie another origin set on this browser (the API's binding cookie of an MCP authorization, ADR-0103 §2). */
  set(name: string, value: string): void {
    this.cookies.set(name, value);
  }
  /** A cookie the browser does not send with a request, e.g. a `SameSite=Lax` one on a cross-site form POST. */
  without(name: string): Jar {
    const copy = new Jar();
    for (const [key, value] of this.cookies) if (key !== name) copy.set(key, value);
    return copy;
  }
  /** Whether the browser holds a cookie, e.g. that nothing was sealed for a consent. */
  has(name: string): boolean {
    return this.cookies.has(name);
  }
}

export const panelOrigin = (): string => new URL(url('/')).origin;

export async function send(jar: Jar, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (jar.header() !== '') headers.set('cookie', jar.header());
  const response = await fetch(path, { redirect: 'manual', ...init, headers });
  jar.absorb(response);
  return response;
}

/** A mutating request as the SPA sends it: JSON, with the Origin of the panel and the CSRF header. */
export const mutate = (jar: Jar, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<Response> =>
  send(jar, path, {
    method,
    headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** Signs in through the provider's handoff with a subject token the fake API understands. */
export async function login(token = 'good'): Promise<Jar> {
  const jar = new Jar();
  const start = await send(jar, '/api/auth/login/dev-idp');
  const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
  const response = await send(jar, '/api/auth/callback', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:4010' },
    body: new URLSearchParams({ state, subject_token: token }),
  });
  expect(response.status).toBe(303);
  return jar;
}
