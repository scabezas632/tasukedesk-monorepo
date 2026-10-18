import { describe, expect, it, vi } from 'vitest';
import { createClient } from '../index.js';

const TICKET = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
const PAGE = { items: [], nextCursor: null };

function clientWith(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>) {
  return createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch: fetchMock });
}

const okFetch = () => vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(PAGE), { status: 200, headers: { 'content-type': 'application/json' } })));

const urlOfFirstCall = (fetchMock: ReturnType<typeof vi.fn<typeof fetch>>): string => {
  const [input] = fetchMock.mock.calls[0] ?? [];
  return typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
};

/** ADR-0067 §7: `GET /v1/tickets/:id/activity?cursor=&limit=`, a page of the ticket's history. */
describe('ticketsActivity', () => {
  it('reads the first page without a query string when no parameter is given', async () => {
    const fetchMock = okFetch();
    expect(await clientWith(fetchMock).ticketsActivity(TICKET)).toEqual(PAGE);
    expect(urlOfFirstCall(fetchMock)).toBe(`https://desk.example.com/v1/tickets/${TICKET}/activity`);
  });

  it('sends the limit and the cursor it is given, encoded, and leaves out the ones it is not', async () => {
    const fetchMock = okFetch();
    const client = clientWith(fetchMock);
    await client.ticketsActivity(TICKET, { limit: 10, cursor: 'a+b/c=' });
    await client.ticketsActivity(TICKET, { limit: 5 });
    const urls = fetchMock.mock.calls.map(([input]) => new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url));
    expect(urls.map((url) => [url.pathname, Object.fromEntries(url.searchParams)])).toEqual([
      [`/v1/tickets/${TICKET}/activity`, { limit: '10', cursor: 'a+b/c=' }],
      [`/v1/tickets/${TICKET}/activity`, { limit: '5' }],
    ]);
    expect(urlOfFirstCall(fetchMock)).toContain('cursor=a%2Bb%2Fc%3D');
  });

  it('encodes the ticket id, so it can never add a segment or a query', async () => {
    const fetchMock = okFetch();
    await clientWith(fetchMock).ticketsActivity('a/b?x=1');
    expect(urlOfFirstCall(fetchMock)).toBe('https://desk.example.com/v1/tickets/a%2Fb%3Fx%3D1/activity');
  });
});
