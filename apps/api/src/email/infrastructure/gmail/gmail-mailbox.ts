import { randomBytes } from 'node:crypto';
import type { SecretSealer } from '../../../shared/application/secret-sealer.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { mailboxTokenContext } from '../../application/mailbox-token.js';
import type { FetchedMail, Mailbox, MailboxAccess, MailboxChange, MailboxChanges, MailboxCleanupFailure, MailboxFailure, SendRejection, SentMail, ThreadMail } from '../../application/ports/mailbox.js';
import { retryAfterOf } from './google-oauth.client.js';
import type { GoogleOAuthClient } from './google-oauth.client.js';

/** ADR-0048 §2: every message the adapter evaluated, accepted or ignored, carries it in Gmail. */
export const PROCESSED_LABEL = 'Tasuke/Procesado';
/** How Gmail's search names a label: lower case, slashes and spaces as hyphens. */
/** Review round 2: a message intake could not take, kept in the mailbox under its own label for a person to look at (never deleted). */
export const QUARANTINE_LABEL = 'Tasuke/Error';
const searchLabel = (name: string): string => `-label:${name.toLowerCase().replace(/[/\s]/g, '-')}`;
const PROCESSED_SEARCH = `${searchLabel(PROCESSED_LABEL)} ${searchLabel(QUARANTINE_LABEL)}`;
const TIMEOUT_MS = 30_000;
/** An access token is used until a minute before it expires. */
const EXPIRY_MARGIN_MS = 60_000;
const HISTORY_PAGES = 50;
const SEARCH_PAGES = 20;

export interface GmailMailboxDeps {
  readonly oauth: GoogleOAuthClient;
  readonly sealer: SecretSealer;
  readonly gmailApiUrl: string;
  readonly clock: Clock;
  readonly fetchImpl?: typeof fetch;
  /** Pages of history one run reads at most (50 by default); a longer backlog is resumed by the next run. */
  readonly historyPages?: number;
}

type Answer = { readonly status: number; readonly body: Record<string, unknown>; readonly retryAfter: string | null };
type Call = { readonly method: 'GET' | 'POST'; readonly path: string; readonly query?: Record<string, string | readonly string[]>; readonly json?: unknown; readonly body?: Buffer; readonly contentType?: string };

/** Gmail's answer to a label id it does not know (`Invalid label: …`, `Label not found`). */
const isLabelNotFound = (body: Record<string, unknown>): boolean => isRecord(body['error']) && /\blabel\b/i.test(textOf(body['error']['message']));
const unavailable = (retryAt?: Date): MailboxFailure => (retryAt === undefined ? { kind: 'UNAVAILABLE' } : { kind: 'UNAVAILABLE', retryAt });
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** A string field of an answer, or empty. */
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const bareMessageId = (value: string): string => value.trim().replace(/^<|>$/g, '');

/** The `Message-ID` of a message asked for as `metadata`. */
function messageIdOf(message: Record<string, unknown>): string | null {
  const headers: unknown[] = isRecord(message['payload']) && Array.isArray(message['payload']['headers']) ? (message['payload']['headers'] as unknown[]) : [];
  const header = headers.find((entry) => isRecord(entry) && textOf(entry['name']).toLowerCase() === 'message-id');
  const value = isRecord(header) && typeof header['value'] === 'string' ? bareMessageId(header['value']) : '';
  return value === '' ? null : value;
}

/** 403 from Gmail is a quota or a rate limit (try later) or a permission taken away (the scope is gone: as revoked). */
function isQuota(body: Record<string, unknown>): boolean {
  const error = isRecord(body['error']) ? body['error'] : {};
  const reasons = Array.isArray(error['errors']) ? error['errors'].map((entry) => (isRecord(entry) ? String(entry['reason']) : '')) : [];
  return reasons.some((reason) => /limit|quota/i.test(reason)) || /limit|quota/i.test(textOf(error['message']));
}

/**
 * The Gmail adapter of the `Mailbox` port (ADR-0048 §2) over the Gmail REST API with plain `fetch` (no client library: a handful of calls). The refresh
 * token is opened from its seal only to ask Google for an access token, which is kept in memory per mailbox until a minute before it expires. Nothing of a
 * request or an answer is logged (codes, tokens, messages).
 */
export class GmailMailbox implements Mailbox {
  private readonly tokens = new Map<string, { readonly sealed: string; readonly accessToken: string; readonly expiresAt: number }>();
  private readonly labels = new Map<string, string>();
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: GmailMailboxDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  async start(access: MailboxAccess): Promise<Result<{ readonly address: string; readonly cursor: string }, MailboxFailure>> {
    const answer = await this.call(access, { method: 'GET', path: '/gmail/v1/users/me/profile' });
    if (answer.isErr()) return answer;
    const { emailAddress, historyId } = answer.unwrap().body;
    if (typeof emailAddress !== 'string' || (typeof historyId !== 'string' && typeof historyId !== 'number')) return Err(unavailable());
    return Ok({ address: emailAddress, cursor: String(historyId) });
  }

  async changesSince(access: MailboxAccess, cursor: string): Promise<Result<MailboxChanges, MailboxFailure>> {
    const ids: string[] = [];
    let pageToken: string | undefined;
    let latest = cursor;
    let lastRecord: string | undefined;
    for (let page = 0; page < (this.deps.historyPages ?? HISTORY_PAGES); page += 1) {
      const answer = await this.call(access, {
        method: 'GET',
        path: '/gmail/v1/users/me/history',
        query: { startHistoryId: cursor, historyTypes: ['messageAdded', 'labelRemoved'], maxResults: '500', ...(pageToken === undefined ? {} : { pageToken }) },
      });
      if (answer.isErr()) {
        const failure = answer.unwrapErr();
        return Err(failure.kind === 'NOT_FOUND' ? { kind: 'CURSOR_EXPIRED' } : failure);
      }
      const body = answer.unwrap().body;
      for (const record of Array.isArray(body['history']) ? body['history'] : []) {
        if (!isRecord(record)) continue;
        if (typeof record['id'] === 'string' || typeof record['id'] === 'number') lastRecord = String(record['id']);
        for (const added of Array.isArray(record['messagesAdded']) ? record['messagesAdded'] : []) {
          const id = isRecord(added) && isRecord(added['message']) ? added['message']['id'] : undefined;
          if (typeof id === 'string') ids.push(id);
        }
        // Taken out of spam by a person (ADR-0048 §2): looked at again now.
        for (const removed of Array.isArray(record['labelsRemoved']) ? record['labelsRemoved'] : []) {
          if (!isRecord(removed) || !Array.isArray(removed['labelIds']) || !removed['labelIds'].includes('SPAM')) continue;
          const message = isRecord(removed['message']) ? removed['message'] : {};
          // Not when it left spam for the trash: nobody says it was not spam, and it may be the mail of an erased ticket.
          if (Array.isArray(message['labelIds']) && message['labelIds'].includes('TRASH')) continue;
          if (typeof message['id'] === 'string') ids.push(message['id']);
        }
      }
      if (typeof body['historyId'] === 'string' || typeof body['historyId'] === 'number') latest = String(body['historyId']);
      pageToken = typeof body['nextPageToken'] === 'string' ? body['nextPageToken'] : undefined;
      if (pageToken === undefined) return Ok({ changes: unique(ids), cursor: latest });
    }
    // A backlog longer than the pages read in one run: what was read is handed over, and the cursor moves to the last record read, so the next run reads
    // what follows it (never the same pages again, which would stall a long backlog for good).
    return Ok({ changes: unique(ids), cursor: lastRecord ?? cursor });
  }

  async recent(access: MailboxAccess, days: number): Promise<Result<MailboxChanges, MailboxFailure>> {
    const started = await this.start(access); // the cursor first: what arrives while the search runs is read by the next poll, never lost between the two
    if (started.isErr()) return started;
    const ids: string[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < SEARCH_PAGES; page += 1) {
      const answer = await this.call(access, {
        method: 'GET',
        path: '/gmail/v1/users/me/messages',
        query: { q: `in:inbox newer_than:${String(days)}d ${PROCESSED_SEARCH}`, maxResults: '500', ...(pageToken === undefined ? {} : { pageToken }) },
      });
      if (answer.isErr()) return answer;
      const body = answer.unwrap().body;
      for (const entry of Array.isArray(body['messages']) ? body['messages'] : []) if (isRecord(entry) && typeof entry['id'] === 'string') ids.push(entry['id']);
      pageToken = typeof body['nextPageToken'] === 'string' ? body['nextPageToken'] : undefined;
      if (pageToken === undefined) break;
    }
    // Gmail lists the newest first: the oldest is handled first, as the customer wrote them.
    return Ok({ changes: unique(ids.reverse()), cursor: started.unwrap().cursor });
  }

  async fetch(access: MailboxAccess, providerMessageId: string): Promise<Result<FetchedMail, MailboxFailure>> {
    const answer = await this.call(access, { method: 'GET', path: `/gmail/v1/users/me/messages/${encodeURIComponent(providerMessageId)}`, query: { format: 'raw' } });
    if (answer.isErr()) return answer;
    const body = answer.unwrap().body;
    const labels = Array.isArray(body['labelIds']) ? body['labelIds'].map(String) : [];
    if (typeof body['raw'] !== 'string' || typeof body['threadId'] !== 'string') return Err(unavailable());
    const processed = await this.labelId(access, PROCESSED_LABEL);
    return Ok({
      providerMessageId,
      threadId: body['threadId'],
      raw: new Uint8Array(Buffer.from(body['raw'], 'base64url')),
      spam: labels.includes('SPAM'),
      sentByMailbox: labels.includes('SENT'),
      processed: processed.isOk() && labels.includes(processed.unwrap()),
    });
  }

  async markProcessed(access: MailboxAccess, providerMessageId: string): Promise<Result<void, MailboxFailure>> {
    return this.label(access, providerMessageId, PROCESSED_LABEL);
  }

  async markQuarantined(access: MailboxAccess, providerMessageId: string): Promise<Result<void, MailboxFailure>> {
    return this.label(access, providerMessageId, QUARANTINE_LABEL);
  }

  /** Puts a label of Tasuke on a message; a label a person deleted in Gmail is found, or created, again (once). */
  private async label(access: MailboxAccess, providerMessageId: string, name: string): Promise<Result<void, MailboxFailure>> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const label = await this.labelId(access, name);
      if (label.isErr()) return label;
      const answer = await this.call(access, { method: 'POST', path: `/gmail/v1/users/me/messages/${encodeURIComponent(providerMessageId)}/modify`, json: { addLabelIds: [label.unwrap()] } }, true);
      if (answer.isErr()) return answer;
      const { status, body } = answer.unwrap();
      if (status < 300) return Ok(undefined);
      // Only Gmail saying the label does not exist means a person deleted it: looked up, or created, again. Any other refusal is answered as it is.
      if (status !== 400 || !isLabelNotFound(body)) return Err(unavailable());
      this.labels.delete(`${access.mailboxId}:${name}`);
    }
    return Err(unavailable());
  }

  async send(access: MailboxAccess, message: { readonly raw: Uint8Array; readonly threadId: string | null }): Promise<Result<SentMail, MailboxFailure | SendRejection>> {
    // The upload endpoint takes a message up to 35 MB (the JSON one, far less): a reply with 18 MB of files fits once encoded (ADR-0049 §2).
    const boundary = `tasuke-${randomBytes(12).toString('hex')}`;
    const metadata = JSON.stringify(message.threadId === null ? {} : { threadId: message.threadId });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`, 'utf8'),
      Buffer.from(message.raw),
      Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
    ]);
    const answer = await this.call(access, { method: 'POST', path: '/upload/gmail/v1/users/me/messages/send', query: { uploadType: 'multipart' }, body, contentType: `multipart/related; boundary=${boundary}` }, true);
    if (answer.isErr()) return answer;
    const sent = answer.unwrap();
    if (sent.status === 400 || sent.status === 413) {
      const error = isRecord(sent.body['error']) ? sent.body['error'] : {};
      return Err({ kind: 'REJECTED', reason: /recipient|invalid (to|cc|bcc)/i.test(textOf(error['message'])) ? 'RECIPIENT_REJECTED' : 'MESSAGE_REJECTED' });
    }
    const id = sent.body['id'];
    const threadId = sent.body['threadId'];
    if (typeof id !== 'string' || typeof threadId !== 'string') return Err(unavailable());
    // What Gmail kept: the Message-ID it carries now (ours, unless Gmail replaced it). Unreadable now, it is unknown, never a failure of a send that happened.
    const kept = await this.sentMessage(access, id);
    return Ok(kept.isOk() ? kept.unwrap() : { providerMessageId: id, threadId, messageIdHeader: null });
  }

  async findSent(access: MailboxAccess, messageIdHeader: string): Promise<Result<Option<SentMail>, MailboxFailure>> {
    const answer = await this.call(access, { method: 'GET', path: '/gmail/v1/users/me/messages', query: { q: `rfc822msgid:${bareMessageId(messageIdHeader)} in:sent`, maxResults: '1' } });
    if (answer.isErr()) return answer;
    const first = Array.isArray(answer.unwrap().body['messages']) ? (answer.unwrap().body['messages'] as unknown[])[0] : undefined;
    if (!isRecord(first) || typeof first['id'] !== 'string') return Ok(None);
    const found = await this.sentMessage(access, first['id']);
    return found.isErr() ? found : Ok(Some(found.unwrap()));
  }

  async sentMessage(access: MailboxAccess, providerMessageId: string): Promise<Result<SentMail, MailboxFailure>> {
    const answer = await this.call(access, { method: 'GET', path: `/gmail/v1/users/me/messages/${encodeURIComponent(providerMessageId)}`, query: { format: 'metadata', metadataHeaders: ['Message-ID'] } });
    if (answer.isErr()) return answer;
    const body = answer.unwrap().body;
    if (typeof body['threadId'] !== 'string') return Err(unavailable());
    return Ok({ providerMessageId, threadId: body['threadId'], messageIdHeader: messageIdOf(body) });
  }

  async findUntrashed(access: MailboxAccess, messageIdHeaders: readonly string[]): Promise<Result<ReadonlyArray<{ readonly providerMessageId: string; readonly threadId: string }>, MailboxCleanupFailure>> {
    if (messageIdHeaders.length === 0) return Ok([]);
    // Braces are Gmail's «any of these». What is trashed leaves the answer, which is how the next run knows what is left.
    const q = `{${messageIdHeaders.map((id) => `rfc822msgid:${bareMessageId(id)}`).join(' ')}} -in:trash`;
    const found: unknown[] = [];
    for (let pageToken: string | undefined, pages = 0; ; pages += 1) {
      if (pages === SEARCH_PAGES) return Err({ kind: 'UNAVAILABLE' }); // part of it would read as all there is
      const answer = await this.cleanup(access, { method: 'GET', path: '/gmail/v1/users/me/messages', query: { q, includeSpamTrash: 'true', maxResults: '500', ...(pageToken === undefined ? {} : { pageToken }) } });
      if (answer.isErr()) return answer;
      const page = answer.unwrap();
      if (Array.isArray(page?.['messages'])) found.push(...(page['messages'] as unknown[]));
      if (typeof page?.['nextPageToken'] !== 'string') break;
      pageToken = page['nextPageToken'];
    }
    return Ok(found.flatMap((entry) => (isRecord(entry) && typeof entry['id'] === 'string' && typeof entry['threadId'] === 'string' ? [{ providerMessageId: entry['id'], threadId: entry['threadId'] }] : [])));
  }

  async thread(access: MailboxAccess, threadId: string): Promise<Result<readonly ThreadMail[], MailboxCleanupFailure>> {
    const answer = await this.cleanup(access, { method: 'GET', path: `/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}`, query: { format: 'metadata', metadataHeaders: ['Message-ID'] } });
    if (answer.isErr()) return answer;
    const body = answer.unwrap();
    if (body === null) return Ok([]);
    if (!Array.isArray(body['messages'])) return Err({ kind: 'UNAVAILABLE' });
    return Ok(
      (body['messages'] as unknown[]).flatMap((message) => {
        if (!isRecord(message) || typeof message['id'] !== 'string') return [];
        return [{ providerMessageId: message['id'], messageIdHeader: messageIdOf(message), trashed: Array.isArray(message['labelIds']) && message['labelIds'].includes('TRASH') }];
      }),
    );
  }

  trashThread(access: MailboxAccess, threadId: string): Promise<Result<void, MailboxCleanupFailure>> {
    return this.trash(access, `threads/${encodeURIComponent(threadId)}`);
  }

  trashMessage(access: MailboxAccess, providerMessageId: string): Promise<Result<void, MailboxCleanupFailure>> {
    return this.trash(access, `messages/${encodeURIComponent(providerMessageId)}`);
  }

  private async trash(access: MailboxAccess, what: string): Promise<Result<void, MailboxCleanupFailure>> {
    const answer = await this.cleanup(access, { method: 'POST', path: `/gmail/v1/users/me/${what}/trash` });
    return answer.isErr() ? answer : Ok(undefined);
  }

  /** The body of the answer, `null` when what is asked about is not there. A permission that is missing and a wish to wait are told apart from the rest. */
  private async cleanup(access: MailboxAccess, call: Call): Promise<Result<Record<string, unknown> | null, MailboxCleanupFailure>> {
    const answered = await this.authorized(access, call);
    if (answered.isErr()) {
      const failure = answered.unwrapErr();
      if (failure.kind === 'REVOKED') return Err({ kind: 'REVOKED' });
      return Err(failure.kind === 'UNAVAILABLE' && failure.retryAt !== undefined ? { kind: 'THROTTLED', retryAt: failure.retryAt } : { kind: 'UNAVAILABLE' });
    }
    const { status, body, retryAfter } = answered.unwrap();
    if (status >= 200 && status < 300) return Ok(body);
    if (status === 404) return Ok(null);
    if (status === 429 || (status === 403 && isQuota(body))) {
      const retryAt = retryAfterOf(retryAfter, this.deps.clock.now());
      return Err(retryAt === undefined ? { kind: 'THROTTLED' } : { kind: 'THROTTLED', retryAt });
    }
    return Err({ kind: status === 403 ? 'FORBIDDEN' : 'UNAVAILABLE' });
  }

  /** The id of a label of Tasuke in this mailbox, created the first time. */
  private async labelId(access: MailboxAccess, name: string): Promise<Result<string, MailboxFailure>> {
    const key = `${access.mailboxId}:${name}`;
    const known = this.labels.get(key);
    if (known !== undefined) return Ok(known);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const listed = await this.call(access, { method: 'GET', path: '/gmail/v1/users/me/labels' });
      if (listed.isErr()) return listed;
      const labels = Array.isArray(listed.unwrap().body['labels']) ? (listed.unwrap().body['labels'] as unknown[]) : [];
      const found = labels.find((label) => isRecord(label) && label['name'] === name);
      if (isRecord(found) && typeof found['id'] === 'string') {
        this.labels.set(key, found['id']);
        return Ok(found['id']);
      }
      const created = await this.call(access, { method: 'POST', path: '/gmail/v1/users/me/labels', json: { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' } }, true);
      if (created.isErr()) return created;
      const id = created.unwrap().body['id'];
      if (created.unwrap().status === 200 && typeof id === 'string') {
        this.labels.set(key, id);
        return Ok(id);
      }
      // 409: another poller created it meanwhile; it is read again.
    }
    return Err(unavailable());
  }

  /**
   * One call with an access token, refreshed once if Gmail refuses it (401). `passThrough4xx`: a 4xx other than 401/403/404/429 is answered to the caller
   * (a send refused, a label that exists) instead of being a failure.
   */
  private async call(access: MailboxAccess, call: Call, passThrough4xx = false): Promise<Result<Answer, MailboxFailure>> {
    const answered = await this.authorized(access, call);
    if (answered.isErr()) return answered;
    const answer = answered.unwrap();
    const { status, body } = answer;
    if (status >= 200 && status < 300) return Ok(answer);
    if (status === 404) return Err({ kind: 'NOT_FOUND' });
    if (status === 429 || status >= 500 || (status === 403 && isQuota(body))) return Err(unavailable(retryAfterOf(answer.retryAfter, this.deps.clock.now())));
    if (status === 403) return Err({ kind: 'REVOKED' }); // the scope was taken away
    if (passThrough4xx) return Ok(answer);
    return Err(unavailable());
  }

  /** The answer of Gmail to one call with an access token that it takes. */
  private async authorized(access: MailboxAccess, call: Call): Promise<Result<Answer, MailboxFailure>> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.accessToken(access, attempt > 0);
      if (token.isErr()) return token;
      const answer = await this.request(token.unwrap(), call);
      if (answer === undefined) return Err(unavailable());
      if (answer.status !== 401) return Ok(answer); // 401: an access token Google no longer takes, refreshed once
    }
    return Err({ kind: 'REVOKED' }); // a fresh access token is refused too
  }

  private async accessToken(access: MailboxAccess, fresh: boolean): Promise<Result<string, MailboxFailure>> {
    const now = this.deps.clock.now().getTime();
    const cached = this.tokens.get(access.mailboxId);
    if (!fresh && cached !== undefined && cached.sealed === access.refreshToken && cached.expiresAt - EXPIRY_MARGIN_MS > now) return Ok(cached.accessToken);
    const refreshToken = await this.deps.sealer.unseal(access.refreshToken, mailboxTokenContext(access.tenantId, access.mailboxId));
    const refreshed = await this.deps.oauth.refresh(refreshToken, this.deps.clock.now());
    if (refreshed.kind === 'REVOKED') {
      this.tokens.delete(access.mailboxId);
      return Err({ kind: 'REVOKED' });
    }
    if (refreshed.kind === 'UNAVAILABLE') return Err(unavailable(refreshed.retryAt));
    this.tokens.set(access.mailboxId, { sealed: access.refreshToken, accessToken: refreshed.accessToken, expiresAt: now + refreshed.expiresInSeconds * 1000 });
    return Ok(refreshed.accessToken);
  }

  private async request(accessToken: string, call: Call): Promise<Answer | undefined> {
    const url = new URL(call.path, this.deps.gmailApiUrl);
    for (const [name, value] of Object.entries(call.query ?? {})) {
      if (typeof value === 'string') url.searchParams.set(name, value);
      else for (const each of value) url.searchParams.append(name, each);
    }
    const headers: Record<string, string> = { authorization: `Bearer ${accessToken}`, accept: 'application/json' };
    let body: string | Buffer | undefined;
    if (call.json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(call.json);
    } else if (call.body !== undefined) {
      headers['content-type'] = call.contentType ?? 'application/octet-stream';
      body = call.body;
    }
    try {
      const response = await this.fetchImpl(url, { method: call.method, headers, ...(body === undefined ? {} : { body }), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      const parsed: unknown = await response.json().catch(() => ({}));
      return { status: response.status, body: isRecord(parsed) ? parsed : {}, retryAfter: response.headers.get('retry-after') };
    } catch {
      return undefined;
    }
  }
}

function unique(ids: readonly string[]): MailboxChange[] {
  return [...new Set(ids)].map((providerMessageId) => ({ providerMessageId }));
}
