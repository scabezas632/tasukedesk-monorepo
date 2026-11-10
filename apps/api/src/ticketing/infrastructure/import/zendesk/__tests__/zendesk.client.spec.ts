import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../../test/fakes/fake-clock.js';
import { ZendeskClient } from '../zendesk.client.js';
import type { ZendeskFailure } from '../zendesk.client.js';
import { CONNECTION, EXPECTED_AUTHORIZATION, FakeZendesk, at, brokenBody, cdnFile, fakeSleeper, incrementalPage, json, redirect, zdTicket } from './fake-zendesk.js';

const INCREMENTAL = '/api/v2/incremental/tickets/cursor.json';

function failureOf<T>(result: { isErr(): boolean; unwrapErr(): ZendeskFailure; unwrap(): T }): ZendeskFailure {
  expect(result.isErr()).toBe(true);
  return result.unwrapErr();
}

describe('ZendeskClient', () => {
  let clock: FakeClock;
  let zendesk: FakeZendesk;
  let sleeper: ReturnType<typeof fakeSleeper>;
  const client = (overrides: Partial<{ requestsPerMinute: number; incrementalRequestsPerMinute: number }> = {}) =>
    new ZendeskClient({ ...CONNECTION, ...overrides }, { clock, sleep: sleeper.sleep, fetchImpl: zendesk.fetch });

  beforeEach(() => {
    clock = new FakeClock();
    zendesk = new FakeZendesk();
    sleeper = fakeSleeper(clock);
  });

  it('reads the first export page from a start time with the account credentials, skipping deleted tickets at the source', async () => {
    zendesk.on(at(INCREMENTAL, { start_time: '1756720800', exclude_deleted: 'true', per_page: '100' }), json(incrementalPage([zdTicket()], 'c1', false)));

    const page = (await client().incrementalTickets({ startTime: new Date('2025-09-01T10:00:00Z') }, 100)).unwrap();

    expect(page.tickets.map((ticket) => ticket.id)).toEqual([101]);
    expect(page.afterCursor).toBe('c1');
    expect(page.endOfStream).toBe(false);
    expect(zendesk.requests[0]?.headers.get('authorization')).toBe(EXPECTED_AUTHORIZATION);
  });

  it('continues the export from a saved cursor', async () => {
    zendesk.on(at(INCREMENTAL, { cursor: 'saved' }), json(incrementalPage([], 'c2', true)));

    const page = (await client().incrementalTickets({ cursor: 'saved' }, 100)).unwrap();

    expect(page.endOfStream).toBe(true);
    expect(zendesk.requests[0]?.url.searchParams.has('start_time')).toBe(false);
  });

  it('waits the seconds a 429 asks for in Retry-After, then retries', async () => {
    zendesk.on(at(INCREMENTAL), json({ error: 'slow down' }, 429, { 'retry-after': '17' }), json(incrementalPage([], 'c1', true)));

    const page = await client().incrementalTickets({ cursor: 'c0' }, 100);

    expect(page.isOk()).toBe(true);
    expect(sleeper.waits).toEqual([17_000]);
    expect(zendesk.requests).toHaveLength(2);
  });

  it('waits until the HTTP date a 429 names in Retry-After, then retries', async () => {
    const in30s = new Date(clock.now().getTime() + 30_000).toUTCString();
    zendesk.on(at(INCREMENTAL), json({ error: 'slow down' }, 429, { 'retry-after': in30s }), json(incrementalPage([], 'c1', true)));

    expect((await client().incrementalTickets({ cursor: 'c0' }, 100)).isOk()).toBe(true);
    expect(sleeper.waits).toEqual([30_000]);
  });

  it.each([
    ['without Retry-After', {}],
    ['with a Retry-After it cannot read', { 'retry-after': 'soon' }],
  ])('waits a minute after a 429 %s', async (_, headers: Record<string, string>) => {
    zendesk.on(at(INCREMENTAL), json({ error: 'slow down' }, 429, headers), json(incrementalPage([], 'c1', true)));

    expect((await client().incrementalTickets({ cursor: 'c0' }, 100)).isOk()).toBe(true);
    expect(sleeper.waits).toEqual([60_000]);
  });

  // ADR-0079 §4: the batched run pauses its scheduler task until Retry-After instead of holding a lane while it waits.
  it('answers a 429 at once with the wait Retry-After asks for, when told not to wait out rate limits', async () => {
    zendesk.on(at(INCREMENTAL), json({ error: 'slow down' }, 429, { 'retry-after': '17' }));
    const immediate = new ZendeskClient(CONNECTION, { clock, sleep: sleeper.sleep, fetchImpl: zendesk.fetch, waitOutRateLimits: false });

    const failure = failureOf(await immediate.incrementalTickets({ cursor: 'c0' }, 100));

    expect(failure).toEqual({ kind: 'UNAVAILABLE', endpoint: 'incremental_tickets', status: 429, retryAfterMs: 17_000 });
    expect(sleeper.waits).toEqual([]);
    expect(zendesk.requests).toHaveLength(1);
  });

  it('reads one ticket by its id (the import phase of a run asks again for each ticket it imports)', async () => {
    zendesk.on(at('/api/v2/tickets/101.json'), json({ ticket: zdTicket() }));

    const ticket = (await client().ticket(101)).unwrap();

    expect(ticket).toMatchObject({ id: 101, status: 'open', brand_id: 3601 });
    expect(zendesk.requests[0]?.headers.get('authorization')).toBe(EXPECTED_AUTHORIZATION);
  });

  it('reports a ticket Zendesk no longer has as NOT_FOUND', async () => {
    zendesk.on(at('/api/v2/tickets/101.json'), json({ error: 'RecordNotFound' }, 404));

    expect(failureOf(await client().ticket(101))).toEqual({ kind: 'NOT_FOUND', endpoint: 'ticket', status: 404 });
  });

  it('reports the endpoint unavailable once its 429 retries are spent', async () => {
    zendesk.on(at(INCREMENTAL), json({ error: 'slow down' }, 429, { 'retry-after': '1' }));

    const failure = failureOf(await client().incrementalTickets({ cursor: 'c0' }, 100));

    expect(failure).toEqual({ kind: 'UNAVAILABLE', endpoint: 'incremental_tickets', status: 429 });
    expect(zendesk.requests).toHaveLength(9);
    expect(sleeper.waits).toEqual(Array.from({ length: 8 }, () => 1000));
  });

  it('retries a response whose body breaks while it is read, as a transient fault, not as a malformed answer', async () => {
    zendesk.on(at(INCREMENTAL), brokenBody(), json(incrementalPage([], 'c1', true)));

    expect((await client().incrementalTickets({ cursor: 'c0' }, 100)).isOk()).toBe(true);
    expect(sleeper.waits).toEqual([1000]);
  });

  it('reports the endpoint unavailable when every body breaks while it is read', async () => {
    zendesk.on(at(INCREMENTAL), brokenBody());

    const failure = failureOf(await client().incrementalTickets({ cursor: 'c0' }, 100));

    expect(failure).toEqual({ kind: 'UNAVAILABLE', endpoint: 'incremental_tickets' });
    expect(zendesk.requests).toHaveLength(4);
  });

  it('still reports a body that is not JSON as malformed, without retrying it', async () => {
    zendesk.on(at(INCREMENTAL), () => new Response('<html>maintenance</html>', { status: 200 }));

    expect(failureOf(await client().incrementalTickets({ cursor: 'c0' }, 100))).toMatchObject({ kind: 'MALFORMED', issues: ['body: invalid_json'] });
    expect(zendesk.requests).toHaveLength(1);
  });

  it('asks the API for JSON', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([], 'c2', true)));

    expect((await client().incrementalTickets({ cursor: 'c0' }, 100)).isOk()).toBe(true);
    expect(zendesk.requests[0]?.headers.get('accept')).toBe('application/json');
  });

  // Seen 2026-11-10: the CDN a file's content_url redirects to answers 406 to `Accept: application/json` and the bytes to `Accept: */*`.
  it('downloads a file through its redirect to the CDN accepting any content type, with the credentials only on the account hop', async () => {
    const content = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    zendesk
      .on(at('/attachments/token/abc/'), redirect('https://p13.zdusercontent.com/attachment/77/abc?token=t1'))
      .on(at('/attachment/77/abc', {}, 'p13.zdusercontent.com'), cdnFile(content, 'image/png'));

    const result = await client().download('https://acme.zendesk.com/attachments/token/abc/?name=screen.png', 1000);

    expect(result.isOk() ? result.unwrap() : result.unwrapErr()).toEqual(content);
    expect(zendesk.requests.map((request) => [request.url.host, request.headers.get('accept'), request.headers.get('authorization')])).toEqual([
      ['acme.zendesk.com', '*/*', EXPECTED_AUTHORIZATION],
      ['p13.zdusercontent.com', '*/*', null],
    ]);
  });

  it('answers a download whose body breaks while it is read as unavailable, never as a thrown fault', async () => {
    zendesk.on(at('/attachments/token/abc/'), brokenBody());

    const result = await client().download('https://acme.zendesk.com/attachments/token/abc/', 1000);

    expect(failureOf(result)).toEqual({ kind: 'UNAVAILABLE', endpoint: 'attachment' });
  });

  it('retries a transient 5xx with a growing backoff and gives up after its attempts', async () => {
    zendesk.on(at(INCREMENTAL), json({}, 503));

    const failure = failureOf(await client().incrementalTickets({ cursor: 'c0' }, 100));

    expect(failure).toMatchObject({ kind: 'UNAVAILABLE', endpoint: 'incremental_tickets', status: 503 });
    expect(zendesk.requests).toHaveLength(4);
    expect(sleeper.waits).toEqual([1000, 2000, 4000]);
  });

  it('recovers when a 5xx is followed by a success', async () => {
    zendesk.on(at(INCREMENTAL), json({}, 502), json(incrementalPage([], 'c1', true)));

    expect((await client().incrementalTickets({ cursor: 'c0' }, 100)).isOk()).toBe(true);
  });

  it('treats a network fault like a transient failure', async () => {
    let calls = 0;
    const failing: typeof fetch = () => {
      calls += 1;
      return Promise.reject(new TypeError('fetch failed'));
    };
    const failure = failureOf(await new ZendeskClient(CONNECTION, { clock, sleep: sleeper.sleep, fetchImpl: failing }).incrementalTickets({ cursor: 'c0' }, 100));

    expect(failure).toMatchObject({ kind: 'UNAVAILABLE', endpoint: 'incremental_tickets' });
    expect(calls).toBe(4);
  });

  it('refuses a response that does not match the expected shape, naming the fields and not their values', async () => {
    zendesk.on(at(INCREMENTAL), json({ tickets: [{ id: 'not-a-number', subject: 'Private subject' }], end_of_stream: false }));

    const failure = failureOf(await client().incrementalTickets({ cursor: 'c0' }, 100));

    expect(failure.kind).toBe('MALFORMED');
    expect(JSON.stringify(failure)).not.toContain('Private subject');
    expect(JSON.stringify(failure)).toContain('tickets/0/id');
  });

  it('answers a refused credential without repeating it', async () => {
    zendesk.on(at(INCREMENTAL), json({ error: 'Couldn’t authenticate you' }, 401));

    const failure = failureOf(await client().incrementalTickets({ cursor: 'c0' }, 100));

    expect(failure).toMatchObject({ kind: 'UNAUTHORIZED', status: 401 });
    expect(zendesk.requests).toHaveLength(1);
    const text = JSON.stringify(failure);
    expect(text).not.toContain(CONNECTION.apiToken);
    expect(text).not.toContain(CONNECTION.email);
  });

  it('keeps to the requests-per-minute budget of the plan', async () => {
    zendesk.on(at('/api/v2/tickets/1/comments.json'), json({ comments: [], meta: { has_more: false }, links: { next: null } }));
    const limited = client({ requestsPerMinute: 2 });

    await limited.comments(1);
    clock.advance({ seconds: 10 });
    await limited.comments(1);
    await limited.comments(1);

    expect(sleeper.waits).toEqual([50_000]);
  });

  it('keeps the export endpoint to its own, smaller budget', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([], 'c1', false)));
    const limited = client({ requestsPerMinute: 400, incrementalRequestsPerMinute: 1 });

    await limited.incrementalTickets({ cursor: 'a' }, 100);
    await limited.incrementalTickets({ cursor: 'b' }, 100);

    expect(sleeper.waits).toEqual([60_000]);
  });

  it('follows the comment pages of a ticket', async () => {
    zendesk
      .on(at('/api/v2/tickets/7/comments.json'), json({ comments: [{ ...commentFixture(1) }], meta: { has_more: true }, links: { next: 'https://acme.zendesk.com/api/v2/tickets/7/comments.json?page[after]=x' } }))
      .on(at('/api/v2/tickets/7/comments.json', { 'page[after]': 'x' }), json({ comments: [{ ...commentFixture(2) }], meta: { has_more: false }, links: { next: null } }));

    const comments = (await client().comments(7)).unwrap();

    expect(comments.map((comment) => comment.id)).toEqual([1, 2]);
  });

  // ADR-0105 §3: without it, Zendesk leaves the images pasted in a comment out of its attachments.
  it('asks Zendesk to list the inline images of the comments among their attachments', async () => {
    zendesk.on(at('/api/v2/tickets/7/comments.json'), json({ comments: [], meta: { has_more: false }, links: { next: null } }));

    await client().comments(7);

    expect(zendesk.requestsTo('/api/v2/tickets/7/comments.json').map((request) => request.url.searchParams.get('include_inline_images'))).toEqual(['true']);
  });

  it('asks for the inline images on every comment page, also when the next link leaves the parameter out', async () => {
    zendesk
      .on(at('/api/v2/tickets/7/comments.json'), json({ comments: [commentFixture(1)], meta: { has_more: true }, links: { next: 'https://acme.zendesk.com/api/v2/tickets/7/comments.json?page[after]=x&page[size]=100' } }))
      .on(at('/api/v2/tickets/7/comments.json', { 'page[after]': 'x' }), json({ comments: [commentFixture(2)], meta: { has_more: true }, links: { next: 'https://acme.zendesk.com/api/v2/tickets/7/comments.json?include_inline_images=true&page[after]=y' } }))
      .on(at('/api/v2/tickets/7/comments.json', { 'page[after]': 'y' }), json({ comments: [commentFixture(3)], meta: { has_more: false }, links: { next: null } }));

    const comments = (await client().comments(7)).unwrap();

    expect(comments.map((comment) => comment.id)).toEqual([1, 2, 3]);
    expect(zendesk.requestsTo('/api/v2/tickets/7/comments.json').map((request) => request.url.searchParams.getAll('include_inline_images'))).toEqual([['true'], ['true'], ['true']]);
  });

  it('never follows a next page that leaves the account', async () => {
    zendesk.on(at('/api/v2/tickets/7/comments.json'), json({ comments: [], meta: { has_more: true }, links: { next: 'https://evil.example/steal' } }));

    const failure = failureOf(await client().comments(7));

    expect(failure.kind).toBe('MALFORMED');
    expect(zendesk.requests.every((request) => request.url.host === 'acme.zendesk.com')).toBe(true);
  });

  it('asks for users in batches of at most 100 ids', async () => {
    zendesk.on(at('/api/v2/users/show_many.json'), (url: URL) => {
      const ids = (url.searchParams.get('ids') ?? '').split(',').map(Number);
      return new Response(JSON.stringify({ users: ids.map((id) => ({ id, name: `User ${id}`, email: null, role: 'end-user' })) }), { status: 200 });
    });

    const users = (await client().users(Array.from({ length: 150 }, (_, index) => index + 1))).unwrap();

    expect(users).toHaveLength(150);
    expect(zendesk.requestsTo('/api/v2/users/show_many.json').map((request) => request.url.searchParams.get('ids')?.split(',').length)).toEqual([100, 50]);
  });

  it('rejects a connection whose subdomain is not a plain host label', () => {
    expect(() => new ZendeskClient({ ...CONNECTION, subdomain: 'evil.example/x' }, { clock, sleep: sleeper.sleep, fetchImpl: zendesk.fetch })).toThrow(/subdomain/);
  });
});

function commentFixture(id: number) {
  return { id, public: true, author_id: 1, body: 'b', plain_body: 'b', created_at: '2026-09-01T10:00:00Z', attachments: [] };
}
