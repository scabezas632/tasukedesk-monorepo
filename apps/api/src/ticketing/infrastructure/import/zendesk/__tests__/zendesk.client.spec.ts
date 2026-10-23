import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../../test/fakes/fake-clock.js';
import { ZendeskClient } from '../zendesk.client.js';
import type { ZendeskFailure } from '../zendesk.client.js';
import { CONNECTION, EXPECTED_AUTHORIZATION, FakeZendesk, at, fakeSleeper, incrementalPage, json, zdTicket } from './fake-zendesk.js';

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
