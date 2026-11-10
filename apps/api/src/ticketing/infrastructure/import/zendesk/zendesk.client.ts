import { z } from 'zod';
import type { Clock } from '../../../../shared/kernel/clock.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { RequestWindow } from './request-window.js';
import {
  brandsPageSchema,
  commentsPageSchema,
  customStatusesPageSchema,
  emailNotificationsPageSchema,
  groupsPageSchema,
  incrementalTicketsSchema,
  meSchema,
  sideConversationsSchema,
  ticketSchema,
  usersSchema,
} from './zendesk.schemas.js';
import type { ZendeskBrand, ZendeskComment, ZendeskCustomStatus, ZendeskGroup, ZendeskMe, ZendeskTicket, ZendeskUser } from './zendesk.schemas.js';

/**
 * How the importer reaches one Zendesk account (ADR-0078 §1): its subdomain, an administrator's address and API token (Basic auth `{email}/token:{token}`),
 * and the requests per minute of the account's plan (200 to 2500). The incremental export has its own budget: 10 per minute, 30 with High Volume. The
 * command reads these from the environment and they are never logged or stored.
 */
export const zendeskConnectionSchema = z.object({
  subdomain: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i, { error: 'zendesk.subdomain.invalid' }),
  email: z.email({ error: 'zendesk.email.invalid' }),
  apiToken: z.string().min(1, { error: 'zendesk.api_token.required' }),
  requestsPerMinute: z.number().int().positive(),
  incrementalRequestsPerMinute: z.number().int().positive().optional(),
});
export type ZendeskConnection = z.infer<typeof zendeskConnectionSchema>;

export interface ZendeskClientDeps {
  readonly clock: Clock;
  /** Waits that long; tests move a fake clock instead. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly fetchImpl?: typeof fetch;
  /**
   * Whether a 429 is waited out here as `Retry-After` asks (the default, the command's way). `false`: answered at once as UNAVAILABLE with the wait
   * (`retryAfterMs`), so the batched run pauses its scheduler task instead of holding a lane (ADR-0079 §4).
   */
  readonly waitOutRateLimits?: boolean;
}

/** What a failure was asking for, for the report and the logs: a label, never a URL (they carry ids only, but the label is enough). */
export type ZendeskEndpoint =
  | 'incremental_tickets'
  | 'ticket'
  | 'ticket_comments'
  | 'email_notifications'
  | 'users'
  | 'side_conversations'
  | 'attachment'
  | 'users_me'
  | 'brands'
  | 'groups'
  | 'custom_statuses';

/**
 * Why a call to Zendesk did not answer, after the client's own retries. Carries no credential, address or content: only the endpoint, the status and, for
 * a response of an unexpected shape, the paths and codes of the fields that did not match.
 */
export type ZendeskFailure =
  | { readonly kind: 'UNAUTHORIZED' | 'FORBIDDEN' | 'NOT_FOUND' | 'REJECTED'; readonly endpoint: ZendeskEndpoint; readonly status: number }
  | { readonly kind: 'UNAVAILABLE'; readonly endpoint: ZendeskEndpoint; readonly status?: number; readonly retryAfterMs?: number }
  | { readonly kind: 'MALFORMED'; readonly endpoint: ZendeskEndpoint; readonly issues: readonly string[] }
  | { readonly kind: 'TOO_LARGE'; readonly endpoint: ZendeskEndpoint };

export type ExportPosition = { readonly startTime: Date } | { readonly cursor: string };
export interface ExportPage {
  readonly tickets: readonly ZendeskTicket[];
  readonly afterCursor: string | null;
  readonly endOfStream: boolean;
}

const API_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
/** A transient failure (5xx, network) is tried again after 1 s, 2 s and 4 s, then reported. */
const MAX_TRANSIENT_RETRIES = 3;
const BACKOFF_MS = 1000;
/** A 429 is waited out as `Retry-After` asks, a bounded number of times (the client-side budget should keep them rare). */
const MAX_RATE_LIMITED_RETRIES = 8;
const DEFAULT_RETRY_AFTER_MS = 60_000;
const DEFAULT_INCREMENTAL_PER_MINUTE = 10;
const CURSOR_PAGE_SIZE = 100;
/** `show_many` takes at most 100 ids (unverified: the documented limit of the endpoint family). */
const USERS_PER_REQUEST = 100;
const MAX_PAGES = 10_000;
/** A catalog (brands, groups, custom statuses) of more pages than this is not one the mapping editor can show: refused as malformed. */
const MAX_CATALOG_PAGES = 100;
const MAX_REDIRECTS = 5;
/** The API answers JSON. A file is whatever type it is, and the CDN its `content_url` redirects to answers 406 to a file asked as `application/json`. */
const API_ACCEPT = 'application/json';
const DOWNLOAD_ACCEPT = '*/*';

const sleepFor = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** RFC 9110 `Retry-After`: seconds or an HTTP date; a minute when absent or unreadable. */
function retryAfterMs(value: string | null, now: Date): number {
  const text = value?.trim() ?? '';
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const date = Date.parse(text);
  return Number.isNaN(date) ? DEFAULT_RETRY_AFTER_MS : Math.max(0, date - now.getTime());
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

/** Why a body could not be read whole: more than allowed, or the connection broke while it was read (a reset, the timeout). */
type ReadFault = 'too_large' | 'broken';

/** The body, or why not: `too_large` when it announces or carries more than `maxBytes` (reading stops there), `broken` when the stream fails mid-way. */
async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array | ReadFault> {
  const announced = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(announced) && announced > maxBytes) {
    await discard(response);
    return 'too_large';
  }
  if (response.body === null) return new Uint8Array();
  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let chunk: Awaited<ReturnType<typeof reader.read>>;
    try {
      chunk = await reader.read();
    } catch {
      return 'broken';
    }
    if (chunk.done) break;
    total += chunk.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return 'too_large';
    }
    chunks.push(chunk.value);
  }
  const content = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    content.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return content;
}

/**
 * The Zendesk Support API as the importer reads it, over the platform `fetch` (ADR-0078). Every response is checked against its schema at this boundary.
 * It keeps to a client-side budget of requests per minute (and the export's smaller one), waits out a `429` as `Retry-After` asks, tries a transient 5xx or
 * network fault again with a bounded backoff, and answers every failure as a `ZendeskFailure`. The credentials go only to the account's own host,
 * `<subdomain>.zendesk.com`, over https: never to a next page or a redirect elsewhere. Nothing is logged here.
 */
export class ZendeskClient {
  private readonly host: string;
  private readonly authorization: string;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly fetchImpl: typeof fetch;
  private readonly general: RequestWindow;
  private readonly incremental: RequestWindow;

  constructor(
    connection: ZendeskConnection,
    private readonly deps: ZendeskClientDeps,
  ) {
    if (!zendeskConnectionSchema.shape.subdomain.safeParse(connection.subdomain).success) throw new Error('Invalid Zendesk subdomain');
    this.host = `${connection.subdomain.toLowerCase()}.zendesk.com`;
    this.authorization = `Basic ${Buffer.from(`${connection.email}/token:${connection.apiToken}`).toString('base64')}`;
    this.sleep = deps.sleep ?? sleepFor;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.general = new RequestWindow(connection.requestsPerMinute, deps.clock, this.sleep);
    this.incremental = new RequestWindow(connection.incrementalRequestsPerMinute ?? DEFAULT_INCREMENTAL_PER_MINUTE, deps.clock, this.sleep);
  }

  /** Whether a URL is the account's own API host over https: the only place the credentials are sent. */
  isAccountUrl(url: URL): boolean {
    return url.protocol === 'https:' && url.host === this.host;
  }

  /** One page of the incremental cursor export (`exclude_deleted=true`), from a start time on the first call and from the saved cursor afterwards. */
  async incrementalTickets(position: ExportPosition, pageSize: number): Promise<Result<ExportPage, ZendeskFailure>> {
    const url = this.url('/api/v2/incremental/tickets/cursor.json', {
      ...('cursor' in position ? { cursor: position.cursor } : { start_time: String(Math.floor(position.startTime.getTime() / 1000)) }),
      per_page: String(pageSize),
      exclude_deleted: 'true',
    });
    const page = await this.getJson('incremental_tickets', url, incrementalTicketsSchema, [this.incremental, this.general]);
    return page.map((body) => ({ tickets: body.tickets, afterCursor: body.after_cursor ?? null, endOfStream: body.end_of_stream }));
  }

  /** One ticket by its id (ADR-0079 §4: the import phase of a run asks again for each ticket it imports). */
  async ticket(ticketId: number): Promise<Result<ZendeskTicket, ZendeskFailure>> {
    const answer = await this.getJson('ticket', this.url(`/api/v2/tickets/${ticketId}.json`), ticketSchema, [this.general]);
    return answer.map((body) => body.ticket);
  }

  /**
   * Every comment of a ticket. `include_inline_images` lists the images pasted in a comment among its attachments, with `inline: true` (ADR-0105 §3); it is
   * asked on every page, in case a next link leaves it out.
   */
  async comments(ticketId: number): Promise<Result<ZendeskComment[], ZendeskFailure>> {
    const everyPage = { include_inline_images: 'true' };
    const first = this.url(`/api/v2/tickets/${ticketId}/comments.json`, { ...everyPage, 'page[size]': String(CURSOR_PAGE_SIZE) });
    return this.allPages('ticket_comments', first, commentsPageSchema, (page) => page.comments, everyPage);
  }

  /** The e-mails Zendesk sent for a ticket: each `message_id` with the comment it carried. */
  async emailNotifications(ticketId: number): Promise<Result<{ messageId: string; commentId: number }[], ZendeskFailure>> {
    const first = this.url('/api/v2/email_notifications.json', { 'filter[ticket_id]': String(ticketId), 'page[size]': String(CURSOR_PAGE_SIZE) });
    return this.allPages('email_notifications', first, emailNotificationsPageSchema, (page) =>
      page.email_notifications.flatMap((item) => (item.message_id && item.comment_id !== null && item.comment_id !== undefined ? [{ messageId: item.message_id, commentId: item.comment_id }] : [])),
    );
  }

  /** The users with these ids, in batches of `show_many`. A user Zendesk no longer has is simply missing from the answer. */
  async users(ids: readonly number[]): Promise<Result<ZendeskUser[], ZendeskFailure>> {
    const found: ZendeskUser[] = [];
    for (let start = 0; start < ids.length; start += USERS_PER_REQUEST) {
      const batch = ids.slice(start, start + USERS_PER_REQUEST);
      const page = await this.getJson('users', this.url('/api/v2/users/show_many.json', { ids: batch.join(',') }), usersSchema, [this.general]);
      if (page.isErr()) return page;
      found.push(...page.unwrap().users);
    }
    return Ok(found);
  }

  /** How many side conversations a ticket has. Without the Collaboration add-on Zendesk answers 403 or 404, which the caller decides about. */
  async sideConversationCount(ticketId: number): Promise<Result<number, ZendeskFailure>> {
    const page = await this.getJson('side_conversations', this.url(`/api/v2/tickets/${ticketId}/side_conversations.json`), sideConversationsSchema, [this.general]);
    return page.map((body) => body.count ?? body.side_conversations?.length ?? 0);
  }

  /** The user of the token (ADR-0079 §2: the test of a connection; unverified, «Verificación pendiente»). */
  async me(): Promise<Result<ZendeskMe, ZendeskFailure>> {
    const answer = await this.getJson('users_me', this.url('/api/v2/users/me.json'), meSchema, [this.general]);
    return answer.map((body) => body.user);
  }

  /** The brands of the account, every page (ADR-0079 §3; unverified). */
  async brands(): Promise<Result<ZendeskBrand[], ZendeskFailure>> {
    return this.catalogPages('brands', this.url('/api/v2/brands.json', { 'page[size]': String(CURSOR_PAGE_SIZE) }), brandsPageSchema, (page) => page.brands);
  }

  /** The groups of the account, every page (ADR-0079 §3; unverified). */
  async groups(): Promise<Result<ZendeskGroup[], ZendeskFailure>> {
    return this.catalogPages('groups', this.url('/api/v2/groups.json', { 'page[size]': String(CURSOR_PAGE_SIZE) }), groupsPageSchema, (page) => page.groups);
  }

  /** The custom statuses of the account (ADR-0079 §3; unverified: documented without pagination, a next page is still followed). */
  async customStatuses(): Promise<Result<ZendeskCustomStatus[], ZendeskFailure>> {
    return this.catalogPages('custom_statuses', this.url('/api/v2/custom_statuses.json'), customStatusesPageSchema, (page) => page.custom_statuses);
  }

  /**
   * The bytes of a file, at most `maxBytes`, asked for as any content type on every hop. Redirects are followed by hand: each hop gets the credentials only
   * if it is the account's own host, so a redirect to a CDN never carries them; a URL that is not https is refused.
   */
  async download(location: string, maxBytes: number): Promise<Result<Uint8Array, ZendeskFailure>> {
    let target: URL;
    try {
      target = new URL(location);
    } catch {
      return Err({ kind: 'MALFORMED', endpoint: 'attachment', issues: ['content_url'] });
    }
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (target.protocol !== 'https:') return Err({ kind: 'REJECTED', endpoint: 'attachment', status: 0 });
      const own = this.isAccountUrl(target);
      const answer = await this.request('attachment', target, { windows: own ? [this.general] : [], authorize: own, accept: DOWNLOAD_ACCEPT, redirect: 'manual', timeoutMs: DOWNLOAD_TIMEOUT_MS });
      if (answer.isErr()) return answer;
      const response = answer.unwrap();
      if (response.status >= 300 && response.status < 400) {
        const next = response.headers.get('location');
        await discard(response);
        if (next === null) return Err({ kind: 'REJECTED', endpoint: 'attachment', status: response.status });
        try {
          target = new URL(next, target);
        } catch {
          return Err({ kind: 'MALFORMED', endpoint: 'attachment', issues: ['location'] });
        }
        continue;
      }
      const content = await readCapped(response, maxBytes);
      if (content === 'too_large') return Err({ kind: 'TOO_LARGE', endpoint: 'attachment' });
      return content === 'broken' ? Err({ kind: 'UNAVAILABLE', endpoint: 'attachment' }) : Ok(content);
    }
    return Err({ kind: 'REJECTED', endpoint: 'attachment', status: 310 });
  }

  private url(pathname: string, params: Record<string, string> = {}): URL {
    const url = new URL(pathname, `https://${this.host}`);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    return url;
  }

  private async allPages<S extends z.ZodType<{ meta?: { has_more?: boolean | undefined } | undefined; links?: { next?: string | null | undefined } | undefined }>, T>(
    endpoint: ZendeskEndpoint,
    first: URL,
    schema: S,
    pick: (page: z.infer<S>) => T[],
    /** Parameters every page must carry: added to a next link that does not have them, never changing one it has. */
    everyPage: Readonly<Record<string, string>> = {},
  ): Promise<Result<T[], ZendeskFailure>> {
    const items: T[] = [];
    let url: URL | undefined = first;
    for (let count = 0; url !== undefined; count += 1) {
      if (count >= MAX_PAGES) return Err({ kind: 'MALFORMED', endpoint, issues: ['links/next'] });
      const page: Result<z.infer<S>, ZendeskFailure> = await this.getJson(endpoint, url, schema, [this.general]);
      if (page.isErr()) return page;
      const body = page.unwrap();
      items.push(...pick(body));
      const next: string | null | undefined = body.links?.next;
      if (next === null || next === undefined || next === '' || body.meta?.has_more === false) break;
      url = URL.canParse(next) ? new URL(next) : undefined;
      if (url === undefined || !this.isAccountUrl(url)) return Err({ kind: 'MALFORMED', endpoint, issues: ['links/next'] });
      for (const [name, value] of Object.entries(everyPage)) if (!url.searchParams.has(name)) url.searchParams.set(name, value);
    }
    return Ok(items);
  }

  /**
   * Every page of a catalog, whichever pagination Zendesk answers with: cursor (`links.next` while `meta.has_more` is not false) or offset (`next_page`). A
   * next page is followed only on the account's own host; more than `MAX_CATALOG_PAGES` is refused as malformed.
   */
  private async catalogPages<S extends z.ZodType<{ meta?: { has_more?: boolean | undefined } | undefined; links?: { next?: string | null | undefined } | undefined; next_page?: string | null | undefined }>, T>(
    endpoint: ZendeskEndpoint,
    first: URL,
    schema: S,
    pick: (page: z.infer<S>) => T[],
  ): Promise<Result<T[], ZendeskFailure>> {
    const items: T[] = [];
    let url: URL = first;
    for (let count = 0; ; count += 1) {
      if (count >= MAX_CATALOG_PAGES) return Err({ kind: 'MALFORMED', endpoint, issues: ['next_page'] });
      const page: Result<z.infer<S>, ZendeskFailure> = await this.getJson(endpoint, url, schema, [this.general]);
      if (page.isErr()) return page;
      const body = page.unwrap();
      items.push(...pick(body));
      const next = body.links?.next ?? body.next_page ?? null;
      if (next === null || next === '' || body.meta?.has_more === false) return Ok(items);
      const parsed = URL.canParse(next) ? new URL(next) : undefined;
      if (parsed === undefined || !this.isAccountUrl(parsed)) return Err({ kind: 'MALFORMED', endpoint, issues: ['next_page'] });
      url = parsed;
    }
  }

  /**
   * One GET read as JSON and checked against its schema. A body that breaks while it is read (a reset, the timeout) is a transient fault, tried again with
   * the same backoff as a 5xx and reported UNAVAILABLE; only a body that arrived whole and is not JSON, or not of the schema, is MALFORMED.
   */
  private async getJson<S extends z.ZodType>(endpoint: ZendeskEndpoint, url: URL, schema: S, windows: readonly RequestWindow[]): Promise<Result<z.infer<S>, ZendeskFailure>> {
    for (let broken = 0; ; broken += 1) {
      const answer = await this.request(endpoint, url, { windows, authorize: true, accept: API_ACCEPT, redirect: 'error', timeoutMs: API_TIMEOUT_MS });
      if (answer.isErr()) return answer;
      let text: string;
      try {
        text = await answer.unwrap().text();
      } catch {
        if (broken >= MAX_TRANSIENT_RETRIES) return Err({ kind: 'UNAVAILABLE', endpoint });
        await this.sleep(BACKOFF_MS * 2 ** broken);
        continue;
      }
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return Err({ kind: 'MALFORMED', endpoint, issues: ['body: invalid_json'] });
      }
      const parsed = schema.safeParse(body);
      if (!parsed.success) return Err({ kind: 'MALFORMED', endpoint, issues: parsed.error.issues.map((issue) => `${issue.path.join('/')}: ${issue.code}`) });
      return Ok(parsed.data);
    }
  }

  /** One GET with the budget, the retries and the status mapping; a response below 400 (a redirect included) is handed back unread. */
  private async request(
    endpoint: ZendeskEndpoint,
    url: URL,
    options: {
      readonly windows: readonly RequestWindow[];
      readonly authorize: boolean;
      readonly accept: typeof API_ACCEPT | typeof DOWNLOAD_ACCEPT;
      readonly redirect: 'error' | 'manual';
      readonly timeoutMs: number;
    },
  ): Promise<Result<Response, ZendeskFailure>> {
    const headers: Record<string, string> = { accept: options.accept };
    if (options.authorize && this.isAccountUrl(url)) headers['authorization'] = this.authorization;
    let transient = 0;
    let rateLimited = 0;
    for (;;) {
      for (const window of options.windows) await window.take();
      let response: Response | undefined;
      try {
        response = await this.fetchImpl(url.href, { method: 'GET', headers, redirect: options.redirect, signal: AbortSignal.timeout(options.timeoutMs) });
      } catch {
        response = undefined;
      }
      if (response === undefined || response.status >= 500) {
        if (response !== undefined) await discard(response);
        transient += 1;
        if (transient > MAX_TRANSIENT_RETRIES) return Err(response === undefined ? { kind: 'UNAVAILABLE', endpoint } : { kind: 'UNAVAILABLE', endpoint, status: response.status });
        await this.sleep(BACKOFF_MS * 2 ** (transient - 1));
        continue;
      }
      if (response.status === 429) {
        await discard(response);
        const waitMs = retryAfterMs(response.headers.get('retry-after'), this.deps.clock.now());
        if (this.deps.waitOutRateLimits === false) return Err({ kind: 'UNAVAILABLE', endpoint, status: 429, retryAfterMs: waitMs });
        rateLimited += 1;
        if (rateLimited > MAX_RATE_LIMITED_RETRIES) return Err({ kind: 'UNAVAILABLE', endpoint, status: 429 });
        await this.sleep(waitMs);
        continue;
      }
      if (response.status < 400) return Ok(response);
      await discard(response);
      const status = response.status;
      if (status === 401) return Err({ kind: 'UNAUTHORIZED', endpoint, status });
      if (status === 403) return Err({ kind: 'FORBIDDEN', endpoint, status });
      if (status === 404) return Err({ kind: 'NOT_FOUND', endpoint, status });
      return Err({ kind: 'REJECTED', endpoint, status });
    }
  }
}
