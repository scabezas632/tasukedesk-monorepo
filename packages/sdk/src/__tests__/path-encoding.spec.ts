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

  // Every generated URL helper, not just the two above: a new operation cannot bring back a raw interpolation. A helper that appends a query string builds its route inside a
  // conditional (`stringifiedParams.length > 0 ? `/v1/...?${stringifiedParams}` : `/v1/...``), so every backtick template that starts with /v1/ is read, wherever it sits on the line.
  it('wraps every interpolation of every generated route in encodeURIComponent, with or without a query string', () => {
    const source = readFileSync(new URL('../generated/endpoints.ts', import.meta.url), 'utf8');
    // Line by line: a template never spans lines, and one stray backtick in a comment must not shift the pairing of the rest of the file.
    const routes = source.split('\n').flatMap((line) => [...line.matchAll(/`(\/v1\/[^`]*)`/g)].map((match) => match[1] ?? ''));
    const interpolated = routes.filter((route) => route.includes('${'));
    expect(interpolated.length).toBeGreaterThan(20);
    for (const route of interpolated) {
      const path = route.split('?')[0] ?? route;
      const raw = [...path.matchAll(/\$\{([^}]*)\}/g)].map((match) => match[1] ?? '').filter((expression) => !expression.startsWith('encodeURIComponent('));
      expect(raw, route).toEqual([]);
    }
    // The helpers with a query string are among the routes read (this is what the old scan missed).
    expect(routes.some((route) => route.includes('?${stringifiedParams}'))).toBe(true);
    expect(routes.filter((route) => route.includes('/agents?') && route.includes('${encodeURIComponent'))).not.toHaveLength(0);
  });

  // F30: encodeURIComponent leaves "." and ".." alone, and a client that normalizes the URL would walk out of the route (/v1/agents/../products). The client refuses them.
  describe('dot segments', () => {
    const rejecting = async (call: (client: ReturnType<typeof clientWith>) => Promise<unknown>) => {
      const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
      await expect(call(clientWith(fetchMock))).rejects.toThrow(TypeError);
      expect(fetchMock).not.toHaveBeenCalled();
    };

    it.each([['.'], ['..']])('refuses %j as a path parameter, before any request', async (value) => {
      await rejecting((client) => client.agentsGet(value));
    });

    it('refuses it in any position of a route with several parameters', async () => {
      await rejecting((client) => client.agentsRevokeRole('a1', '..'));
      await rejecting((client) => client.agentsRevokeRole('.', 'p1'));
    });

    it('does not repeat the value in the message', async () => {
      const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
      const error = await clientWith(fetchMock).agentsGet('..').catch((e: unknown) => e);
      expect((error as Error).message).not.toContain('..');
    });

    it.each([['a..b'], ['..a'], ['a.'], ['...'], ['.hidden'], ['1.0']])('lets %j through: only a segment that is exactly . or .. walks', async (value) => {
      const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
      await clientWith(fetchMock).agentsGet(value);
      expect(urlOfFirstCall(fetchMock)).toBe(`https://desk.example.com/v1/agents/${encodeURIComponent(value)}`);
    });

    it('takes a value that spells the dots in percent encoding as the text it is: it is encoded again, so it cannot walk', async () => {
      const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
      await clientWith(fetchMock).agentsGet('%2e%2e');
      expect(urlOfFirstCall(fetchMock)).toBe('https://desk.example.com/v1/agents/%252e%252e');
    });
  });
});
