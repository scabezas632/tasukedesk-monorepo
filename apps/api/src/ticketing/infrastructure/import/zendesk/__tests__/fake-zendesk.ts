import type { FakeClock } from '../../../../../../test/fakes/fake-clock.js';

/** A request the fake received: the URL and the headers it carried. */
export interface SeenRequest {
  readonly url: URL;
  readonly headers: Headers;
}

type Respond = (url: URL) => Response;
type Match = (url: URL) => boolean;

/** Matches a path of the account and, when given, the query parameters that must be present with these values. */
export const at =
  (pathname: string, params: Record<string, string> = {}, host = 'acme.zendesk.com'): Match =>
  (url) =>
    url.host === host && url.pathname === pathname && Object.entries(params).every(([name, value]) => url.searchParams.get(name) === value);

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Respond => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
export const bytes = (content: Uint8Array, status = 200, headers: Record<string, string> = {}): Respond => () => new Response(content, { status, headers });
export const redirect = (location: string): Respond => () => new Response(null, { status: 302, headers: { location } });
/** A response whose body breaks after its first bytes, as a reset connection or a timeout while reading does. */
export const brokenBody = (status = 200): Respond => () =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"tick'));
        controller.error(new TypeError('terminated'));
      },
    }),
    { status, headers: { 'content-type': 'application/json' } },
  );

/**
 * A fake Zendesk (and anything else on the network) behind `fetch`: each route answers its responses in order, the last one again for later calls. A
 * request no route matches is a test bug and answers 599 so it never passes silently.
 */
export class FakeZendesk {
  readonly requests: SeenRequest[] = [];
  private readonly routes: { match: Match; responses: Respond[]; served: number }[] = [];

  on(match: Match, ...responses: Respond[]): this {
    this.routes.unshift({ match, responses, served: 0 });
    return this;
  }

  readonly fetch: typeof fetch = (input, init) => Promise.resolve().then(() => this.answer(input, init));

  private answer(input: Parameters<typeof fetch>[0], init: RequestInit | undefined): Response {
    const url = new URL(input instanceof Request ? input.url : String(input));
    this.requests.push({ url, headers: new Headers(init?.headers) });
    const route = this.routes.find((candidate) => candidate.match(url));
    if (route === undefined) return new Response(`no route for ${url.pathname}`, { status: 599 });
    const respond = route.responses[Math.min(route.served, route.responses.length - 1)];
    route.served += 1;
    if (respond === undefined) throw new Error('route without responses');
    return respond(url);
  }

  requestsTo(pathname: string): SeenRequest[] {
    return this.requests.filter((request) => request.url.pathname === pathname);
  }
}

/** A sleeper that moves the fake clock instead of waiting, and remembers each wait. */
export function fakeSleeper(clock: FakeClock): { readonly sleep: (ms: number) => Promise<void>; readonly waits: number[] } {
  const waits: number[] = [];
  return {
    waits,
    sleep: (ms) => {
      waits.push(ms);
      clock.advance({ milliseconds: ms });
      return Promise.resolve();
    },
  };
}

export const CONNECTION = { subdomain: 'acme', email: 'admin@acme.example', apiToken: 'secret-token-123', requestsPerMinute: 400 } as const;
export const EXPECTED_AUTHORIZATION = `Basic ${Buffer.from('admin@acme.example/token:secret-token-123').toString('base64')}`;

export const BRAND_ID = 3601;
export const GROUP_ID = 3701;
export const PRODUCT_ID = '0192f0a0-0000-7000-8000-000000000001';
export const TEAM_ID = '0192f0a0-0000-7000-8000-000000000002';
export const STATUS_ID = '0192f0a0-0000-7000-8000-000000000003';

export function zdTicket(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 101,
    status: 'open',
    custom_status_id: null,
    brand_id: BRAND_ID,
    group_id: GROUP_ID,
    requester_id: 1,
    assignee_id: 2,
    subject: 'Cannot log in',
    priority: 'high',
    created_at: '2026-09-01T10:00:00Z',
    updated_at: '2026-09-02T11:00:00Z',
    via: { channel: 'email' },
    ...overrides,
  };
}

export function zdComment(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 5001,
    type: 'Comment',
    public: true,
    author_id: 1,
    body: 'Hello **there**',
    html_body: '<p>Hello <b>there</b></p>',
    plain_body: 'Hello there',
    created_at: '2026-09-01T10:00:00Z',
    attachments: [],
    ...overrides,
  };
}

export const REQUESTER = { id: 1, name: 'Ana Customer', email: 'ana@customer.example', role: 'end-user' };
export const AGENT = { id: 2, name: 'Bruno Agent', email: 'bruno@acme.example', role: 'agent' };

export const incrementalPage = (tickets: unknown[], afterCursor: string | null, endOfStream: boolean) => ({
  tickets,
  after_cursor: afterCursor,
  after_url: afterCursor === null ? null : `https://acme.zendesk.com/api/v2/incremental/tickets/cursor.json?cursor=${afterCursor}`,
  before_cursor: null,
  before_url: null,
  end_of_stream: endOfStream,
});

export const commentsPage = (comments: unknown[], next: string | null = null) => ({ comments, meta: { has_more: next !== null }, links: { next } });
export const notificationsPage = (items: unknown[], next: string | null = null) => ({ email_notifications: items, meta: { has_more: next !== null }, links: { next } });
