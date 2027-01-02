/**
 * A fake of the Google endpoints the e-mail channel uses (ADR-0048 §2): the OAuth consent and token endpoints, the revocation endpoint and the parts of the
 * Gmail API the adapter calls (profile, history, messages, threads, labels, send, trash). No real Google endpoint is ever called by the tests.
 *
 * Written in erasable TypeScript with Node built-ins only, so it also runs as a process of its own (`node apps/api/test/support/fake-google-server.ts`
 * from the repository; deliberately not a script of the package, which becomes the image) for the browser tests of the panel, which drive it over `/_fake/*`.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeGmailMessage {
  readonly id: string;
  threadId: string;
  readonly labelIds: Set<string>;
  raw: Buffer;
  readonly internalDate: number;
}

interface HistoryRecord {
  readonly id: number;
  readonly messagesAdded?: Array<{ message: { id: string; threadId: string; labelIds: string[] } }>;
  readonly labelsRemoved?: Array<{ message: { id: string; threadId: string; labelIds: string[] }; labelIds: string[] }>;
  readonly labelsAdded?: Array<{ message: { id: string; threadId: string; labelIds: string[] }; labelIds: string[] }>;
}

interface FakeAccount {
  readonly email: string;
  historyId: number;
  /** History before this id is gone: asking from an older id answers 404, as Gmail does. */
  oldestHistoryId: number;
  readonly messages: Map<string, FakeGmailMessage>;
  readonly labels: Map<string, { id: string; name: string; type: 'system' | 'user' }>;
  readonly history: HistoryRecord[];
  readonly refreshTokens: Set<string>;
  readonly accessTokens: Map<string, number>;
  /** The scope a consent grants: `gmail.modify` unless a test takes it away. */
  grantedScope: string;
}

interface Failure {
  readonly method: string;
  readonly path: RegExp;
  readonly status: number;
  readonly body: unknown;
  readonly headers: Record<string, string>;
  remaining: number;
}

export interface FakeGoogleOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly port?: number;
}

const GMAIL_MODIFY = 'https://www.googleapis.com/auth/gmail.modify';
const SYSTEM_LABELS = ['INBOX', 'SPAM', 'SENT', 'TRASH', 'DRAFT', 'UNREAD', 'IMPORTANT'];

const base64url = (value: Buffer): string => value.toString('base64url');
const fromBase64url = (value: string): Buffer => Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** The value of a header of a raw message (first occurrence, unfolded). */
export function headerOf(raw: Buffer, name: string): string | undefined {
  const text = raw.toString('latin1');
  const end = text.search(/\r?\n\r?\n/);
  const head = (end < 0 ? text : text.slice(0, end)).replace(/\r?\n[ \t]+/g, ' ');
  const line = head.split(/\r?\n/).find((candidate) => candidate.toLowerCase().startsWith(`${name.toLowerCase()}:`));
  return line === undefined ? undefined : line.slice(name.length + 1).trim();
}

function replaceHeader(raw: Buffer, name: string, value: string): Buffer {
  const text = raw.toString('latin1');
  const pattern = new RegExp(`^${name}:.*$`, 'im');
  return Buffer.from(pattern.test(text) ? text.replace(pattern, `${name}: ${value}`) : `${name}: ${value}\r\n${text}`, 'latin1');
}

const bareId = (value: string): string => value.trim().replace(/^<|>$/g, '');

export class FakeGoogle {
  private readonly accounts = new Map<string, FakeAccount>();
  private readonly codes = new Map<string, { email: string; redirectUri: string; challenge: string; scope: string }>();
  private readonly failures: Failure[] = [];
  private server: Server | undefined;
  private nextId = 1;
  /** Gmail replaces the `Message-ID` of a sent message (the case ADR-0048 §8 asks the pilot to check against real Gmail). */
  rewriteMessageId = false;
  /** How many mails a search answers at once. Gmail may answer fewer than it was asked for, and says that there are more. */
  searchPage = Infinity;
  /** The account the consent screen signs in as; `undefined`: the `login_hint`. */
  consentAs: string | undefined;
  /** The person refuses the consent. */
  denyConsent = false;
  /** Every request, for assertions (method and path, never a body). */
  readonly requests: Array<{ method: string; path: string }> = [];
  url = '';

  private readonly options: FakeGoogleOptions;

  constructor(options: FakeGoogleOptions) {
    this.options = options;
  }

  /** The OAuth client an installation registered (ADR-0048 §2). */
  get clientId(): string {
    return this.options.clientId;
  }

  async start(): Promise<string> {
    this.server = createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        response.writeHead(500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { code: 500, message: error instanceof Error ? error.message : 'fault' } }));
      });
    });
    await new Promise<void>((resolve) => this.server?.listen(this.options.port ?? 0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${String((this.server.address() as AddressInfo).port)}`;
    return this.url;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve, reject) => (this.server === undefined ? resolve() : this.server.close((error) => (error === undefined ? resolve() : reject(error)))));
  }

  /** Endpoints of this fake, as the API's configuration names them. */
  endpoints(): { authorizationUrl: string; tokenUrl: string; revokeUrl: string; gmailApiUrl: string } {
    return { authorizationUrl: `${this.url}/o/oauth2/v2/auth`, tokenUrl: `${this.url}/token`, revokeUrl: `${this.url}/revoke`, gmailApiUrl: this.url };
  }

  account(email: string): FakeAccount {
    let account = this.accounts.get(email.toLowerCase());
    if (account === undefined) {
      account = {
        email: email.toLowerCase(),
        historyId: 1000,
        oldestHistoryId: 1,
        messages: new Map(),
        labels: new Map(SYSTEM_LABELS.map((id) => [id, { id, name: id, type: 'system' as const }])),
        history: [],
        refreshTokens: new Set(),
        accessTokens: new Map(),
        grantedScope: GMAIL_MODIFY,
      };
      this.accounts.set(account.email, account);
    }
    return account;
  }

  /** Forgets every account, code, failure and request: a test starts from an empty Google. */
  reset(): void {
    this.accounts.clear();
    this.codes.clear();
    this.failures.length = 0;
    this.requests.length = 0;
    this.rewriteMessageId = false;
    this.searchPage = Infinity;
    this.consentAs = undefined;
    this.denyConsent = false;
  }

  /** A refresh token of `email` minted without the consent screen (a test that starts connected). */
  refreshTokenFor(email: string): string {
    const token = `1//refresh-${base64url(randomBytes(12))}`;
    this.account(email).refreshTokens.add(token);
    return token;
  }

  /** A message arrives in `email`'s mailbox (INBOX by default; `SPAM` for the provider's verdict). Threads like Gmail: by the references to a known message. */
  deliver(email: string, raw: Buffer | string, options: { labelIds?: readonly string[] | undefined; threadId?: string | undefined } = {}): FakeGmailMessage {
    const account = this.account(email);
    const bytes = typeof raw === 'string' ? Buffer.from(raw, 'utf8') : raw;
    const message: FakeGmailMessage = { id: this.id('msg'), threadId: options.threadId ?? this.threadOf(account, bytes), labelIds: new Set(options.labelIds ?? ['INBOX', 'UNREAD']), raw: bytes, internalDate: Date.now() };
    account.messages.set(message.id, message);
    this.recordHistory(account, { messagesAdded: [{ message: this.summary(message) }] });
    return message;
  }

  /** A person takes a message out of spam in Gmail: the history says the label was removed (ADR-0048 §2). */
  notSpam(email: string, messageId: string): void {
    const account = this.account(email);
    const message = account.messages.get(messageId);
    if (message === undefined) throw new Error('No such message');
    message.labelIds.delete('SPAM');
    message.labelIds.add('INBOX');
    this.recordHistory(account, { labelsRemoved: [{ message: this.summary(message), labelIds: ['SPAM'] }] });
  }

  /** Google no longer keeps the history before now: the next `history.list` from an older id is a 404. */
  expireHistory(email: string): void {
    const account = this.account(email);
    account.historyId += 10;
    account.oldestHistoryId = account.historyId;
  }

  /** The password of the mailbox changed: every token of the account stops working (`invalid_grant`, 401). */
  revoke(email: string): void {
    const account = this.account(email);
    account.refreshTokens.clear();
    account.accessTokens.clear();
  }

  /** The next `times` requests matching `method` and `path` answer `status` with `body`. */
  failNext(method: string, path: RegExp, status: number, times = 1, body: unknown = { error: { code: status, message: 'fake failure' } }, headers: Record<string, string> = {}): void {
    this.failures.push({ method, path, status, body, headers, remaining: times });
  }

  /** A person deleted a label of the mailbox in Gmail (the processed one, for example): its id is gone from the mailbox and its messages. */
  deleteLabel(email: string, name: string): void {
    const account = this.account(email);
    const label = [...account.labels.values()].find((candidate) => candidate.name === name);
    if (label === undefined) return;
    account.labels.delete(label.id);
    for (const message of account.messages.values()) message.labelIds.delete(label.id);
  }

  /** The ids of the messages in the trash. */
  inTrash(email: string): string[] {
    return [...this.account(email).messages.values()].filter((message) => message.labelIds.has('TRASH')).map((message) => message.id);
  }

  /** What the mailbox sent, oldest first, as raw text. */
  sent(email: string): Array<{ id: string; threadId: string; raw: string }> {
    return [...this.account(email).messages.values()].filter((message) => message.labelIds.has('SENT')).map((message) => ({ id: message.id, threadId: message.threadId, raw: message.raw.toString('utf8') }));
  }

  labelsOf(email: string, messageId: string): string[] {
    const account = this.account(email);
    const message = account.messages.get(messageId);
    if (message === undefined) return [];
    return [...message.labelIds].map((id) => account.labels.get(id)?.name ?? id);
  }

  private id(prefix: string): string {
    this.nextId += 1;
    return `${prefix}${this.nextId.toString(16).padStart(12, '0')}`;
  }

  private summary(message: FakeGmailMessage): { id: string; threadId: string; labelIds: string[] } {
    return { id: message.id, threadId: message.threadId, labelIds: [...message.labelIds] };
  }

  private threadOf(account: FakeAccount, raw: Buffer): string {
    const references = `${headerOf(raw, 'In-Reply-To') ?? ''} ${headerOf(raw, 'References') ?? ''}`.split(/\s+/).filter(Boolean).map(bareId);
    for (const message of account.messages.values()) {
      const own = headerOf(message.raw, 'Message-ID');
      if (own !== undefined && references.includes(bareId(own))) return message.threadId;
    }
    return this.id('thr');
  }

  private recordHistory(account: FakeAccount, record: Omit<HistoryRecord, 'id'>): void {
    account.historyId += 1;
    account.history.push({ id: account.historyId, ...record });
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://fake');
    const method = request.method ?? 'GET';
    if (!url.pathname.startsWith('/_fake/')) this.requests.push({ method, path: url.pathname });
    const failure = this.failures.find((candidate) => candidate.remaining > 0 && candidate.method === method && candidate.path.test(url.pathname));
    if (failure !== undefined) {
      failure.remaining -= 1;
      return send(response, failure.status, failure.body, failure.headers);
    }
    const body = await readBody(request);
    if (url.pathname.startsWith('/_fake/')) return this.control(url, body, response);
    if (method === 'GET' && url.pathname === '/o/oauth2/v2/auth') return this.authorize(url, response);
    if (method === 'POST' && url.pathname === '/token') return this.token(new URLSearchParams(body.toString('utf8')), response);
    if (method === 'POST' && url.pathname === '/revoke') return this.revokeToken(url, body, response);
    const account = this.bearer(request);
    if (account === undefined) return send(response, 401, { error: { code: 401, message: 'Request had invalid authentication credentials.', status: 'UNAUTHENTICATED' } });
    if (!account.grantedScope.includes(GMAIL_MODIFY)) return send(response, 403, { error: { code: 403, message: 'Request had insufficient authentication scopes.', errors: [{ reason: 'insufficientPermissions' }] } });
    if (method === 'POST' && url.pathname === '/upload/gmail/v1/users/me/messages/send') return this.sendUpload(account, request, body, response);
    const path = url.pathname.replace(/^\/gmail\/v1\/users\/me/, '');
    if (method === 'GET' && path === '/profile') return send(response, 200, { emailAddress: account.email, historyId: String(account.historyId), messagesTotal: account.messages.size });
    if (method === 'GET' && path === '/history') return this.historyList(account, url, response);
    if (method === 'GET' && path === '/labels') return send(response, 200, { labels: [...account.labels.values()] });
    if (method === 'POST' && path === '/labels') return this.createLabel(account, JSON.parse(body.toString('utf8')) as { name: string }, response);
    if (method === 'GET' && path === '/messages') return this.search(account, url, response);
    if (method === 'POST' && path === '/messages/send') {
      const { raw, threadId } = JSON.parse(body.toString('utf8')) as { raw: string; threadId?: string };
      return this.store(account, fromBase64url(raw), threadId, response);
    }
    const modify = /^\/messages\/([^/]+)\/modify$/.exec(path);
    if (method === 'POST' && modify !== null) return this.modify(account, modify[1] ?? '', JSON.parse(body.toString('utf8')) as { addLabelIds?: string[]; removeLabelIds?: string[] }, response);
    const trash = /^\/messages\/([^/]+)\/trash$/.exec(path);
    if (method === 'POST' && trash !== null) {
      const message = account.messages.get(trash[1] ?? '');
      if (message === undefined) return send(response, 404, { error: { code: 404, message: 'Requested entity was not found.' } });
      this.moveToTrash(account, message);
      return send(response, 200, this.summary(message));
    }
    const thread = /^\/threads\/([^/]+?)(\/trash)?$/.exec(path);
    if (thread !== null) return this.thread(account, method, thread[1] ?? '', thread[2] !== undefined, url, response);
    const get = /^\/messages\/([^/]+)$/.exec(path);
    if (method === 'GET' && get !== null) return this.get(account, get[1] ?? '', url, response);
    return send(response, 404, { error: { code: 404, message: 'Not Found' } });
  }

  /** As Gmail: a message in the trash is no longer in the inbox nor in spam, and the history says which labels left. */
  private moveToTrash(account: FakeAccount, message: FakeGmailMessage): void {
    const removed = ['INBOX', 'SPAM'].filter((label) => message.labelIds.delete(label));
    message.labelIds.add('TRASH');
    this.recordHistory(account, { ...(removed.length === 0 ? {} : { labelsRemoved: [{ message: this.summary(message), labelIds: removed }] }), labelsAdded: [{ message: this.summary(message), labelIds: ['TRASH'] }] });
  }

  private thread(account: FakeAccount, method: string, id: string, trash: boolean, url: URL, response: ServerResponse): void {
    const messages = [...account.messages.values()].filter((message) => message.threadId === id);
    if (messages.length === 0 || method !== (trash ? 'POST' : 'GET')) return send(response, 404, { error: { code: 404, message: 'Requested entity was not found.' } });
    if (trash) for (const message of messages) this.moveToTrash(account, message);
    send(response, 200, { id, messages: messages.map((message) => ({ ...this.summary(message), payload: { headers: this.headersOf(message, url) } })) });
  }

  private headersOf(message: FakeGmailMessage, url: URL): Array<{ name: string; value: string }> {
    const wanted = url.searchParams.getAll('metadataHeaders').map((name) => name.toLowerCase());
    return ['Message-ID', 'Subject', 'To', 'From'].filter((name) => wanted.length === 0 || wanted.includes(name.toLowerCase())).flatMap((name) => {
      const value = headerOf(message.raw, name);
      return value === undefined ? [] : [{ name, value }];
    });
  }

  private control(url: URL, body: Buffer, response: ServerResponse): void {
    const input = body.length === 0 ? {} : (JSON.parse(body.toString('utf8')) as Record<string, unknown>);
    switch (url.pathname) {
      case '/_fake/deliver': {
        const message = this.deliver(String(input['email']), Buffer.from(String(input['raw']), 'base64'), { labelIds: input['labelIds'] as string[] | undefined });
        return send(response, 200, { id: message.id, threadId: message.threadId });
      }
      case '/_fake/health':
        return send(response, 200, { ok: true });
      case '/_fake/sent':
        return send(response, 200, { sent: this.sent(String(input['email'])) });
      case '/_fake/revoke':
        this.revoke(String(input['email']));
        return send(response, 200, {});
      default:
        return send(response, 404, {});
    }
  }

  /** The consent screen: signs in as `consentAs` (or the `login_hint`) and comes back to the client's redirect URI with a code, or with `access_denied`. */
  private authorize(url: URL, response: ServerResponse): void {
    const params = url.searchParams;
    const redirectUri = params.get('redirect_uri') ?? '';
    const target = new URL(redirectUri);
    target.searchParams.set('state', params.get('state') ?? '');
    if (params.get('client_id') !== this.options.clientId || params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256') {
      target.searchParams.set('error', 'invalid_request');
    } else if (this.denyConsent) {
      target.searchParams.set('error', 'access_denied');
    } else {
      const email = (this.consentAs ?? params.get('login_hint') ?? '').toLowerCase();
      const code = `4/code-${base64url(randomBytes(12))}`;
      this.codes.set(code, { email, redirectUri, challenge: params.get('code_challenge') ?? '', scope: this.account(email).grantedScope });
      target.searchParams.set('code', code);
      target.searchParams.set('scope', this.account(email).grantedScope);
    }
    response.writeHead(302, { location: target.href });
    response.end();
  }

  private token(form: URLSearchParams, response: ServerResponse): void {
    if (form.get('client_id') !== this.options.clientId || form.get('client_secret') !== this.options.clientSecret) return send(response, 401, { error: 'invalid_client' });
    if (form.get('grant_type') === 'authorization_code') {
      const code = this.codes.get(form.get('code') ?? '');
      this.codes.delete(form.get('code') ?? '');
      const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (code === undefined || code.redirectUri !== form.get('redirect_uri') || code.challenge !== challenge) return send(response, 400, { error: 'invalid_grant' });
      const account = this.account(code.email);
      const refresh = `1//refresh-${base64url(randomBytes(12))}`;
      account.refreshTokens.add(refresh);
      return send(response, 200, { access_token: this.mintAccess(account), expires_in: 3599, refresh_token: refresh, scope: code.scope, token_type: 'Bearer' });
    }
    if (form.get('grant_type') === 'refresh_token') {
      const account = [...this.accounts.values()].find((candidate) => candidate.refreshTokens.has(form.get('refresh_token') ?? ''));
      if (account === undefined) return send(response, 400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
      return send(response, 200, { access_token: this.mintAccess(account), expires_in: 3599, scope: account.grantedScope, token_type: 'Bearer' });
    }
    return send(response, 400, { error: 'unsupported_grant_type' });
  }

  private revokeToken(url: URL, body: Buffer, response: ServerResponse): void {
    const token = url.searchParams.get('token') ?? new URLSearchParams(body.toString('utf8')).get('token') ?? '';
    for (const account of this.accounts.values()) {
      if (account.refreshTokens.delete(token)) account.accessTokens.clear();
      account.accessTokens.delete(token);
    }
    send(response, 200, {});
  }

  private mintAccess(account: FakeAccount): string {
    const token = `ya29.fake-${base64url(randomBytes(12))}`;
    account.accessTokens.set(token, Date.now() + 3_599_000);
    return token;
  }

  private bearer(request: IncomingMessage): FakeAccount | undefined {
    const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
    if (token === undefined) return undefined;
    return [...this.accounts.values()].find((account) => (account.accessTokens.get(token) ?? 0) > Date.now());
  }

  private historyList(account: FakeAccount, url: URL, response: ServerResponse): void {
    const start = Number(url.searchParams.get('startHistoryId'));
    if (!Number.isSafeInteger(start) || start < account.oldestHistoryId) return send(response, 404, { error: { code: 404, message: 'Requested entity was not found.', status: 'NOT_FOUND' } });
    const offset = Number(url.searchParams.get('pageToken') ?? '0');
    const records = account.history.filter((record) => record.id > start);
    const page = records.slice(offset, offset + 2); // small pages: the adapter must follow nextPageToken
    const more = offset + 2 < records.length;
    send(response, 200, { history: page.length === 0 ? undefined : page, historyId: String(account.historyId), ...(more ? { nextPageToken: String(offset + 2) } : {}) });
  }

  private createLabel(account: FakeAccount, input: { name: string }, response: ServerResponse): void {
    if ([...account.labels.values()].some((label) => label.name === input.name)) return send(response, 409, { error: { code: 409, message: 'Label name exists or conflicts' } });
    const label = { id: this.id('Label_'), name: input.name, type: 'user' as const };
    account.labels.set(label.id, label);
    send(response, 200, label);
  }

  /**
   * `messages.list` with the few search terms the adapter uses: `rfc822msgid:`, `in:sent`, `in:inbox`, `-in:trash`, `newer_than:Nd`, `-label:` and `{a b}` (any of
   * them). As Gmail, what is in spam or in the trash is left out without `includeSpamTrash`.
   */
  private search(account: FakeAccount, url: URL, response: ServerResponse): void {
    const terms: string[] = (url.searchParams.get('q') ?? '').match(/\{[^}]*\}|\S+/g) ?? [];
    const labelSlug = (name: string): string => name.toLowerCase().replace(/[/\s]/g, '-');
    const everywhere = url.searchParams.get('includeSpamTrash') === 'true';
    const matching = (message: FakeGmailMessage, term: string): boolean => {
      if (term.startsWith('{')) return term.slice(1, -1).split(/\s+/).filter(Boolean).some((each) => matching(message, each));
      if (term.startsWith('rfc822msgid:')) return bareId(headerOf(message.raw, 'Message-ID') ?? '') === bareId(term.slice('rfc822msgid:'.length));
      if (term === 'in:sent') return message.labelIds.has('SENT');
      if (term === 'in:inbox') return message.labelIds.has('INBOX');
      if (term === '-in:trash') return !message.labelIds.has('TRASH');
      const newer = /^newer_than:(\d+)d$/.exec(term);
      if (newer !== null) return message.internalDate >= Date.now() - Number(newer[1]) * 86_400_000;
      if (term.startsWith('-label:')) return ![...message.labelIds].some((id) => labelSlug(account.labels.get(id)?.name ?? id) === term.slice('-label:'.length));
      return false;
    };
    const all = [...account.messages.values()].filter((message) => (everywhere || !(message.labelIds.has('TRASH') || message.labelIds.has('SPAM'))) && terms.every((term) => matching(message, term)));
    const offset = Number(url.searchParams.get('pageToken') ?? '0');
    const matches = all.slice(offset, offset + this.searchPage);
    const more = offset + this.searchPage < all.length ? { nextPageToken: String(offset + this.searchPage) } : {};
    send(response, 200, { ...more, messages: matches.length === 0 ? undefined : matches.map((message) => ({ id: message.id, threadId: message.threadId })), resultSizeEstimate: matches.length });
  }

  private modify(account: FakeAccount, id: string, input: { addLabelIds?: string[]; removeLabelIds?: string[] }, response: ServerResponse): void {
    const message = account.messages.get(id);
    if (message === undefined) return send(response, 404, { error: { code: 404, message: 'Requested entity was not found.' } });
    for (const label of input.addLabelIds ?? []) {
      if (!account.labels.has(label)) return send(response, 400, { error: { code: 400, message: 'Invalid label' } });
      message.labelIds.add(label);
    }
    for (const label of input.removeLabelIds ?? []) message.labelIds.delete(label);
    if ((input.addLabelIds ?? []).length > 0) this.recordHistory(account, { labelsAdded: [{ message: this.summary(message), labelIds: input.addLabelIds ?? [] }] });
    send(response, 200, this.summary(message));
  }

  private get(account: FakeAccount, id: string, url: URL, response: ServerResponse): void {
    const message = account.messages.get(id);
    if (message === undefined) return send(response, 404, { error: { code: 404, message: 'Requested entity was not found.' } });
    const format = url.searchParams.get('format') ?? 'full';
    if (format === 'raw') return send(response, 200, { ...this.summary(message), raw: base64url(message.raw), historyId: String(account.historyId), internalDate: String(message.internalDate) });
    send(response, 200, { ...this.summary(message), payload: { headers: this.headersOf(message, url) } });
  }

  /** The upload endpoint, `uploadType=multipart`: a JSON part (the thread) and the message itself (`message/rfc822`), as the Gmail API takes a large message. */
  private sendUpload(account: FakeAccount, request: IncomingMessage, body: Buffer, response: ServerResponse): void {
    const boundary = /boundary="?([^";]+)"?/.exec(request.headers['content-type'] ?? '')?.[1];
    if (boundary === undefined) return send(response, 400, { error: { code: 400, message: 'Missing boundary' } });
    const parts = body.toString('latin1').split(`--${boundary}`).slice(1, -1).map((part) => {
      const split = part.indexOf('\r\n\r\n');
      return { head: part.slice(0, split), content: part.slice(split + 4).replace(/\r\n$/, '') };
    });
    const metadata = parts.find((part) => /application\/json/i.test(part.head));
    const message = parts.find((part) => /message\/rfc822/i.test(part.head));
    if (metadata === undefined || message === undefined) return send(response, 400, { error: { code: 400, message: 'Bad multipart' } });
    const { threadId } = JSON.parse(metadata.content) as { threadId?: string };
    this.store(account, Buffer.from(message.content, 'latin1'), threadId, response);
  }

  private store(account: FakeAccount, raw: Buffer, threadId: string | undefined, response: ServerResponse): void {
    const to = headerOf(raw, 'To');
    if (to === undefined || !to.includes('@')) return send(response, 400, { error: { code: 400, message: 'Invalid To header', errors: [{ reason: 'invalidArgument', message: 'Invalid To header' }] } });
    let bytes = raw;
    if (this.rewriteMessageId || headerOf(raw, 'Message-ID') === undefined) bytes = replaceHeader(bytes, 'Message-ID', `<CA+fake${base64url(randomBytes(9))}@mail.gmail.com>`);
    const message: FakeGmailMessage = { id: this.id('snt'), threadId: threadId !== undefined && [...account.messages.values()].some((known) => known.threadId === threadId) ? threadId : this.threadOf(account, bytes), labelIds: new Set(['SENT']), raw: bytes, internalDate: Date.now() };
    account.messages.set(message.id, message);
    this.recordHistory(account, { messagesAdded: [{ message: this.summary(message) }] });
    send(response, 200, this.summary(message));
  }
}

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** Started from the command line (the browser tests): `FAKE_GOOGLE_PORT`, `FAKE_GOOGLE_CLIENT_ID`, `FAKE_GOOGLE_CLIENT_SECRET`. */
if (process.argv[1] !== undefined && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const fake = new FakeGoogle({ clientId: process.env['FAKE_GOOGLE_CLIENT_ID'] ?? 'tasuke-e2e', clientSecret: process.env['FAKE_GOOGLE_CLIENT_SECRET'] ?? 'secret', port: Number(process.env['FAKE_GOOGLE_PORT'] ?? 3625) });
  void fake.start().then((url) => console.log(`fake google on ${url}`));
}
