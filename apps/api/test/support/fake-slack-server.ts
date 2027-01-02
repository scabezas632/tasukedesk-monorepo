/**
 * A fake of the Slack Web API the adapter calls (ADR-0054): `auth.test`, `apps.connections.open`, `conversations.list`, `conversations.info`,
 * `conversations.history`, `conversations.replies` (with pages), `chat.postMessage`, `chat.update` (a top-level message by channel and ts, edited in place), `chat.delete` (only
 * what the bot posted; a deleted parent leaves a tombstone over its replies), `users.info`, SP-19's answers to who acted: `chat.postEphemeral`, `views.open` and `views.update` (by view id, with Slack's `hash` check), and the Home tab of ADR-0074:
 * `views.publish` (one view per user, with Slack's `hash` check). No real Slack endpoint is ever called by the tests. Tokens are checked against the ones the fake was given: a bot token for the bot
 * methods, the app-level token for `apps.connections.open`. A test can make a method answer `429` with `Retry-After`, or fail with a Slack error, a few times.
 *
 * Written in erasable TypeScript with Node built-ins only, so it also runs as a process of its own (`node apps/api/test/support/fake-slack-server.ts` from the
 * repository; deliberately not a script of the package, which becomes the image) for the browser tests of the panel, which drive it over `/_fake/*`.
 */
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeSlackChannel {
  readonly id: string;
  readonly name: string;
  readonly isPrivate?: boolean;
  readonly isExtShared?: boolean;
  readonly isArchived?: boolean;
  /** Whether the bot was invited: only those are listed (`conversations.list` answers every visible one; the adapter keeps the member ones). */
  readonly isMember?: boolean;
}

export interface FakeSlackUser {
  readonly id: string;
  readonly email?: string;
  readonly deleted?: boolean;
  readonly isBot?: boolean;
}

export interface FakeSlackCall {
  readonly method: string;
  readonly token: string | undefined;
  readonly body: Record<string, unknown>;
}

export interface FakeSlackPost {
  readonly channel: string;
  readonly ts: string;
  readonly threadTs: string | undefined;
  readonly text: string;
  readonly blocks: unknown;
  readonly metadata: unknown;
  /** Who wrote it, for a message of a person (`write`); absent for the bot's. */
  readonly user?: string;
}

/** A message edited with `chat.update`: what it was replaced with. */
export interface FakeSlackUpdate {
  readonly channel: string;
  readonly ts: string;
  readonly text: string;
  readonly blocks: unknown;
  readonly metadata: unknown;
}

export interface FakeSlackEphemeral {
  readonly channel: string;
  readonly user: string;
  readonly threadTs: string | undefined;
  readonly text: string;
  readonly blocks: unknown;
}

export interface FakeSlackView {
  readonly triggerId: string;
  readonly view: Record<string, unknown>;
}

export interface FakeSlackViewUpdate {
  readonly viewId: string;
  /** The hash the replacement was sent with, if any. */
  readonly hash: string | undefined;
  readonly view: Record<string, unknown>;
}

export interface FakeSlackHome {
  readonly userId: string;
  readonly view: Record<string, unknown>;
  /** The hash the publication was sent with, if any. */
  readonly hash: string | undefined;
}

export interface FakeSlackOptions {
  readonly botToken: string;
  readonly appToken: string;
  readonly team?: { readonly id: string; readonly name: string };
  readonly botUserId?: string;
  readonly port?: number;
}

interface Failure {
  readonly method: string;
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly headers: Record<string, string>;
  remaining: number;
}

interface Delay {
  readonly method: string;
  readonly ms: number;
  remaining: number;
}

const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
};

async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (raw === '') return {};
  if ((req.headers['content-type'] ?? '').includes('application/json')) return JSON.parse(raw) as Record<string, unknown>;
  const params = new URLSearchParams(raw);
  const body: Record<string, unknown> = {};
  for (const [key, value] of params) {
    // The SDK form-encodes objects (blocks) as JSON text.
    body[key] = /^[[{]/.test(value) ? (JSON.parse(value) as unknown) : value;
  }
  return body;
}

export class FakeSlackServer {
  readonly calls: FakeSlackCall[] = [];
  readonly posts: FakeSlackPost[] = [];
  /** Every message edited (`chat.update`), in order; the post itself shows the edit too. */
  readonly updates: FakeSlackUpdate[] = [];
  readonly ephemerals: FakeSlackEphemeral[] = [];
  readonly views: FakeSlackView[] = [];
  /** Every modal replaced (`views.update`), in order. */
  readonly viewUpdates: FakeSlackViewUpdate[] = [];
  /** The ids of the modals opened, in the order of `views`. */
  readonly openedViewIds: string[] = [];
  /** The hash of each open modal: a replacement with another hash is a `hash_conflict`, one of an unknown id `not_found`, as in Slack. */
  private readonly viewHashes = new Map<string, string>();
  /** Every Home view published, in order (`views.publish`). */
  readonly homes: FakeSlackHome[] = [];
  /** The hash of each user's current Home view: a publication with another hash is a `hash_conflict`, as in Slack. */
  private readonly homeHashes = new Map<string, string>();
  readonly channels = new Map<string, FakeSlackChannel>();
  readonly users = new Map<string, FakeSlackUser>();
  /** Every message deleted (`chat.delete`), in order; it leaves `posts`. */
  readonly deletes: Array<{ readonly channel: string; readonly ts: string }> = [];
  /** The deleted parents that still hold replies: Slack leaves a placeholder in their place. */
  private readonly tombstones = new Set<string>();
  /** How many messages a page of `conversations.replies` holds; all of them on one page when unset. */
  private repliesPageSize: number | undefined;
  private readonly failures: Failure[] = [];
  private readonly delays: Delay[] = [];
  /** How many channels a page of `conversations.list` holds; all of them on one page when unset. */
  private listPageSize: number | undefined;
  private server: Server | undefined;
  private sequence = 0;
  private botToken: string;
  private appToken: string;

  constructor(private readonly options: FakeSlackOptions) {
    this.botToken = options.botToken;
    this.appToken = options.appToken;
  }

  /** The base URL to give the adapter (`SLACK_API_URL`), ending with a slash as the SDK expects. */
  get apiUrl(): string {
    const address = this.server?.address() as AddressInfo | null | undefined;
    if (address === undefined || address === null) throw new Error('The fake Slack server is not listening');
    return `http://127.0.0.1:${address.port}/api/`;
  }

  /** The tokens this fake accepts from now on: the old ones are revoked. */
  rotate(tokens: { readonly botToken?: string; readonly appToken?: string }): void {
    if (tokens.botToken !== undefined) this.botToken = tokens.botToken;
    if (tokens.appToken !== undefined) this.appToken = tokens.appToken;
  }

  addChannel(channel: FakeSlackChannel): void {
    this.channels.set(channel.id, channel);
  }

  addUser(user: FakeSlackUser): void {
    this.users.set(user.id, user);
  }

  /** A person writes in a channel, or in a thread of it; answers the message's ts. */
  write(channel: string, threadTs: string | undefined, user: string): string {
    const ts = this.nextTs();
    this.posts.push({ channel, ts, threadTs, text: 'written by a person', blocks: undefined, metadata: undefined, user });
    return ts;
  }

  /** `conversations.replies` answers `size` messages a page, with a `next_cursor` while more remain. */
  paginateReplies(size: number): void {
    this.repliesPageSize = size;
  }

  /** The hash of the Home view Slack shows `userId` now (what `app_home_opened` and a press in the Home tab carry), if one was published. */
  homeHashOf(userId: string): string | undefined {
    return this.homeHashes.get(userId);
  }

  /** The next `times` calls of `method` answer a 429 with this `Retry-After` (seconds). */
  rateLimit(method: string, retryAfterSeconds: number, times = 1): void {
    this.failures.push({ method, status: 429, body: { ok: false, error: 'ratelimited' }, headers: { 'retry-after': String(retryAfterSeconds) }, remaining: times });
  }

  /** The next `times` calls of `method` answer `{ ok: false, error }` (HTTP 200, as Slack does). */
  fail(method: string, error: string, times = 1): void {
    this.failures.push({ method, status: 200, body: { ok: false, error }, headers: {}, remaining: times });
  }

  /** The next `times` calls of `method` answer `body` as it is (HTTP 200), whatever Slack would have said. */
  respond(method: string, body: Record<string, unknown>, times = 1): void {
    this.failures.push({ method, status: 200, body, headers: {}, remaining: times });
  }

  /** The next `times` calls of `method` are done as usual, but answered only after `ms` (a client that gives up first never learns they were). */
  delay(method: string, ms: number, times = 1): void {
    this.delays.push({ method, ms, remaining: times });
  }

  /** `conversations.list` answers `size` channels a page, with a `next_cursor` while more remain. */
  paginate(size: number): void {
    this.listPageSize = size;
  }

  reset(): void {
    this.listPageSize = undefined;
    this.calls.length = 0;
    this.posts.length = 0;
    this.deletes.length = 0;
    this.tombstones.clear();
    this.repliesPageSize = undefined;
    this.updates.length = 0;
    this.ephemerals.length = 0;
    this.views.length = 0;
    this.viewUpdates.length = 0;
    this.openedViewIds.length = 0;
    this.viewHashes.clear();
    this.homes.length = 0;
    this.homeHashes.clear();
    this.failures.length = 0;
    this.delays.length = 0;
    this.channels.clear();
    this.users.clear();
    this.botToken = this.options.botToken;
    this.appToken = this.options.appToken;
  }

  async start(): Promise<this> {
    this.server = createServer((req, res) => void this.handle(req, res).catch(() => json(res, 500, { ok: false, error: 'fake_failure' })));
    await new Promise<void>((resolve) => this.server?.listen(this.options.port ?? 0, '127.0.0.1', resolve));
    return this;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => (this.server === undefined ? resolve() : this.server.close(() => resolve())));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://fake');
    if (url.pathname.startsWith('/_fake/')) return this.control(url.pathname.slice('/_fake/'.length), await bodyOf(req), res);
    const method = url.pathname.replace(/^\/api\//, '');
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const body = await bodyOf(req);
    this.calls.push({ method, token, body });
    const failure = this.failures.find((candidate) => candidate.method === method && candidate.remaining > 0);
    if (failure !== undefined) {
      failure.remaining -= 1;
      return json(res, failure.status, failure.body, failure.headers);
    }
    const answer = this.answer(method, token, body);
    const delay = this.delays.find((candidate) => candidate.method === method && candidate.remaining > 0);
    if (delay !== undefined) {
      delay.remaining -= 1;
      await new Promise((resolve) => setTimeout(resolve, delay.ms));
      if (res.destroyed) return;
    }
    return json(res, 200, answer);
  }

  /** What Slack answers to a call that passed the failures a test set up; a post is kept at once, before any delay of its answer. */
  private answer(method: string, token: string | undefined, body: Record<string, unknown>): Record<string, unknown> {
    if (method === 'apps.connections.open') {
      if (token !== this.appToken) return { ok: false, error: 'invalid_auth' };
      return { ok: true, url: 'wss://fake-slack.invalid/link' };
    }
    if (token !== this.botToken) return { ok: false, error: 'invalid_auth' };
    switch (method) {
      case 'auth.test':
        return { ok: true, team: this.options.team?.name ?? 'Acme', team_id: this.options.team?.id ?? 'T0FAKE', user_id: this.botUserId, bot_id: 'B0BOT' };
      case 'conversations.list': {
        const all = [...this.channels.values()].filter((channel) => channel.isArchived !== true).map((channel) => this.channelJson(channel));
        const from = Number(body['cursor'] ?? '0');
        const size = this.listPageSize ?? all.length;
        const next = from + size < all.length ? String(from + size) : '';
        return { ok: true, channels: all.slice(from, from + size), response_metadata: { next_cursor: next } };
      }
      case 'conversations.info': {
        const channel = this.channels.get(String(body['channel']));
        return channel === undefined ? { ok: false, error: 'channel_not_found' } : { ok: true, channel: this.channelJson(channel) };
      }
      case 'conversations.history': {
        // The channel's top-level messages from `oldest` on, newest first, with their metadata when asked for; one page.
        const oldest = Number(body['oldest'] ?? '0');
        const withMetadata = String(body['include_all_metadata']) === 'true';
        const messages = this.posts
          .filter((post) => post.channel === body['channel'] && post.threadTs === undefined && Number(post.ts) >= oldest)
          .reverse()
          .map((post) => ({ type: 'message', ts: post.ts, text: post.text, ...(withMetadata && post.metadata !== undefined ? { metadata: post.metadata } : {}) }));
        return { ok: true, messages, has_more: false, response_metadata: { next_cursor: '' } };
      }
      case 'chat.postMessage': {
        const channel = this.channels.get(String(body['channel']));
        if (channel === undefined) return { ok: false, error: 'channel_not_found' };
        if (channel.isMember === false) return { ok: false, error: 'not_in_channel' };
        const ts = this.nextTs();
        const threadTs = typeof body['thread_ts'] === 'string' ? body['thread_ts'] : undefined;
        this.posts.push({ channel: channel.id, ts, threadTs, text: typeof body['text'] === 'string' ? body['text'] : '', blocks: body['blocks'], metadata: body['metadata'] });
        // A message to a user's id lands in the direct conversation, whose id is what Slack answers.
        return { ok: true, channel: channel.id.startsWith('U') ? `D${channel.id.slice(1)}` : channel.id, ts };
      }
      case 'conversations.replies': {
        const channelId = this.channelIdOf(body['channel']);
        const refused = this.unreadable(channelId);
        if (refused !== undefined) return refused;
        const ts = String(body['ts']);
        const thread = this.posts.filter((post) => post.channel === channelId && (post.ts === ts || post.threadTs === ts)).sort((a, b) => a.ts.localeCompare(b.ts));
        const tombstone = this.tombstones.has(`${channelId}|${ts}`);
        if (thread.length === 0 && !tombstone) return { ok: false, error: 'thread_not_found' };
        const withMetadata = String(body['include_all_metadata']) === 'true';
        const all = [
          ...(tombstone ? [{ type: 'message', subtype: 'tombstone', user: 'USLACKBOT', ts, text: 'This message was deleted.' }] : []),
          ...thread.map((post) => ({
            type: 'message',
            user: post.user ?? this.botUserId,
            ts: post.ts,
            text: post.text,
            ...(post.threadTs === undefined ? {} : { thread_ts: post.threadTs }),
            ...(withMetadata && post.metadata !== undefined ? { metadata: post.metadata } : {}),
          })),
        ];
        // The cursor is the ts the next page starts at, so a deletion between two pages skips nothing.
        const from = typeof body['cursor'] === 'string' ? body['cursor'] : '';
        const rest = all.filter((message) => message.ts >= from);
        const size = this.repliesPageSize ?? rest.length;
        const next = rest[size]?.ts ?? '';
        return { ok: true, messages: rest.slice(0, size), has_more: next !== '', response_metadata: { next_cursor: next } };
      }
      case 'chat.delete': {
        const channelId = this.channelIdOf(body['channel']);
        const refused = this.unreadable(channelId);
        if (refused !== undefined) return refused;
        const index = this.posts.findIndex((post) => post.channel === channelId && post.ts === body['ts']);
        const post = this.posts[index];
        if (post === undefined) return { ok: false, error: 'message_not_found' };
        if (post.user !== undefined && post.user !== this.botUserId) return { ok: false, error: 'cant_delete_message' };
        this.posts.splice(index, 1);
        this.deletes.push({ channel: channelId, ts: post.ts });
        if (post.threadTs === undefined && this.posts.some((other) => other.channel === channelId && other.threadTs === post.ts)) this.tombstones.add(`${channelId}|${post.ts}`);
        return { ok: true, channel: String(body['channel']), ts: post.ts };
      }
      case 'chat.update': {
        // As Slack: the message is found by its channel and ts; the text replaces it, and blocks or metadata only when the edit carries them.
        const index = this.posts.findIndex((post) => post.channel === body['channel'] && post.ts === body['ts']);
        const post = this.posts[index];
        if (post === undefined) return { ok: false, error: 'message_not_found' };
        const text = typeof body['text'] === 'string' ? body['text'] : '';
        const edited = { ...post, text, ...(body['blocks'] === undefined ? {} : { blocks: body['blocks'] }), ...(body['metadata'] === undefined ? {} : { metadata: body['metadata'] }) };
        this.posts[index] = edited;
        this.updates.push({ channel: post.channel, ts: post.ts, text, blocks: body['blocks'], metadata: body['metadata'] });
        return { ok: true, channel: post.channel, ts: post.ts, text };
      }
      case 'chat.postEphemeral': {
        const channel = this.channels.get(String(body['channel']));
        if (channel === undefined) return { ok: false, error: 'channel_not_found' };
        const threadTs = typeof body['thread_ts'] === 'string' ? body['thread_ts'] : undefined;
        this.ephemerals.push({ channel: channel.id, user: String(body['user']), threadTs, text: typeof body['text'] === 'string' ? body['text'] : '', blocks: body['blocks'] });
        return { ok: true, message_ts: `1760000001.${String(this.ephemerals.length).padStart(6, '0')}` };
      }
      case 'views.open': {
        if (typeof body['trigger_id'] !== 'string' || typeof body['view'] !== 'object' || body['view'] === null) return { ok: false, error: 'invalid_arguments' };
        this.views.push({ triggerId: body['trigger_id'], view: body['view'] as Record<string, unknown> });
        const id = `V${String(this.views.length).padStart(6, '0')}`;
        const hash = `1760000003.${String(this.views.length).padStart(6, '0')}`;
        this.openedViewIds.push(id);
        this.viewHashes.set(id, hash);
        return { ok: true, view: { ...(body['view'] as Record<string, unknown>), id, hash } };
      }
      case 'views.update': {
        const viewId = body['view_id'];
        const view = body['view'];
        if (typeof viewId !== 'string' || typeof view !== 'object' || view === null) return { ok: false, error: 'invalid_arguments' };
        const current = this.viewHashes.get(viewId);
        if (current === undefined) return { ok: false, error: 'not_found' };
        const hash = typeof body['hash'] === 'string' ? body['hash'] : undefined;
        if (hash !== undefined && hash !== current) return { ok: false, error: 'hash_conflict' };
        this.viewUpdates.push({ viewId, hash, view: view as Record<string, unknown> });
        const next = `1760000004.${String(this.viewUpdates.length).padStart(6, '0')}`;
        this.viewHashes.set(viewId, next);
        return { ok: true, view: { ...(view as Record<string, unknown>), id: viewId, hash: next } };
      }
      case 'views.publish': {
        const userId = body['user_id'];
        const view = body['view'];
        if (typeof userId !== 'string' || typeof view !== 'object' || view === null) return { ok: false, error: 'invalid_arguments' };
        const hash = typeof body['hash'] === 'string' ? body['hash'] : undefined;
        if (hash !== undefined && hash !== this.homeHashes.get(userId)) return { ok: false, error: 'hash_conflict' };
        this.homes.push({ userId, view: view as Record<string, unknown>, hash });
        const next = `1760000002.${String(this.homes.length).padStart(6, '0')}`;
        this.homeHashes.set(userId, next);
        return { ok: true, view: { id: `VHOME${userId}`, type: 'home', hash: next } };
      }
      case 'users.info': {
        const user = this.users.get(String(body['user']));
        if (user === undefined) return { ok: false, error: 'user_not_found' };
        return { ok: true, user: { id: user.id, deleted: user.deleted ?? false, is_bot: user.isBot ?? false, profile: user.email === undefined ? {} : { email: user.email } } };
      }
      default:
        return { ok: false, error: 'unknown_method' };
    }
  }

  private get botUserId(): string {
    return this.options.botUserId ?? 'U0BOT';
  }

  private nextTs(): string {
    this.sequence += 1;
    return `1760000000.${String(this.sequence).padStart(6, '0')}`;
  }

  /** The channel a call names: a direct conversation is kept under the user it is with. */
  private channelIdOf(raw: unknown): string {
    const id = String(raw);
    return id.startsWith('D') && this.channels.has(`U${id.slice(1)}`) ? `U${id.slice(1)}` : id;
  }

  private unreadable(channelId: string): Record<string, unknown> | undefined {
    const channel = this.channels.get(channelId);
    if (channel === undefined) return { ok: false, error: 'channel_not_found' };
    return channel.isMember === false ? { ok: false, error: 'not_in_channel' } : undefined;
  }

  private channelJson(channel: FakeSlackChannel): Record<string, unknown> {
    return { id: channel.id, name: channel.name, is_private: channel.isPrivate ?? false, is_ext_shared: channel.isExtShared ?? false, is_archived: channel.isArchived ?? false, is_member: channel.isMember ?? true };
  }

  /** The browser tests' handle on the fake: reset it, add channels, read what was posted. */
  private control(action: string, body: Record<string, unknown>, res: ServerResponse): void {
    if (action === 'reset') {
      this.reset();
      return json(res, 200, { ok: true });
    }
    if (action === 'channels') {
      this.addChannel(body as unknown as FakeSlackChannel);
      return json(res, 200, { ok: true });
    }
    if (action === 'posts') return json(res, 200, { posts: this.posts });
    if (action === 'homes') return json(res, 200, { homes: this.homes });
    return json(res, 404, { ok: false });
  }
}

// Run as a process of its own (browser tests of the panel): `node apps/api/test/support/fake-slack-server.ts`.
if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  const server = await new FakeSlackServer({
    botToken: process.env['FAKE_SLACK_BOT_TOKEN'] ?? 'xoxb-fake-bot-token',
    appToken: process.env['FAKE_SLACK_APP_TOKEN'] ?? 'xapp-fake-app-token',
    port: Number(process.env['FAKE_SLACK_PORT'] ?? '3730'),
  }).start();
  process.stdout.write(`fake slack on ${server.apiUrl}\n`);
}
