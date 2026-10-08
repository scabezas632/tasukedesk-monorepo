import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createClient } from '../index.js';

/** A value that, left raw, would change the route: another segment, a query string, a fragment, an encoded slash. */
const HOSTILE = 'a/../b?x=1#frag%2F ü';
const ENCODED = encodeURIComponent(HOSTILE);

function clientWith(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>) {
  return createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'apiKey', key: 'k' }, fetch: fetchMock });
}

const urlOfFirstCall = (fetchMock: ReturnType<typeof vi.fn<typeof fetch>>): string => {
  const [input] = fetchMock.mock.calls[0] ?? [];
  return typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
};

describe('path parameters', () => {
  it('encodes a single path parameter, so it can never add a segment, a query or a fragment', async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
    await clientWith(fetchMock).agentsGet(HOSTILE);
    expect(urlOfFirstCall(fetchMock)).toBe(`https://desk.example.com/v1/agents/${ENCODED}`);
  });

  it('encodes every parameter of a route that has several', async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
    await clientWith(fetchMock).agentsRevokeRole(HOSTILE, 'p/1');
    expect(urlOfFirstCall(fetchMock)).toBe(`https://desk.example.com/v1/agents/${ENCODED}/roles/p%2F1`);
  });

  it('leaves an ordinary id untouched', async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
    await clientWith(fetchMock).agentsGet('0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b');
    expect(urlOfFirstCall(fetchMock)).toBe('https://desk.example.com/v1/agents/0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b');
  });

  // Every generated URL helper, not just the two above: a new operation cannot bring back a raw interpolation.
  it('wraps every interpolation of every generated route in encodeURIComponent', () => {
    const source = readFileSync(new URL('../generated/endpoints.ts', import.meta.url), 'utf8');
    const routes = [...source.matchAll(/return `(\/v1\/[^`]*)`/g)].map((match) => match[1] ?? '');
    const interpolated = routes.filter((route) => route.includes('${'));
    expect(interpolated.length).toBeGreaterThan(20);
    for (const route of interpolated) {
      const path = route.split('?')[0] ?? route;
      const raw = [...path.matchAll(/\$\{([^}]*)\}/g)].map((match) => match[1] ?? '').filter((expression) => !expression.startsWith('encodeURIComponent('));
      expect(raw, route).toEqual([]);
    }
  });
});
