import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeSecretSealer } from '../../../../../test/fakes/fake-secret-sealer.js';
import { FakeGoogle } from '../../../../../test/support/fake-google-server.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { MailboxAccess } from '../../../application/ports/mailbox.js';
import { mailboxTokenContext } from '../../../application/mailbox-token.js';
import { GmailMailbox } from '../gmail-mailbox.js';
import { GoogleOAuthClient } from '../google-oauth.client.js';

const MAILBOX = '00000000-0000-7000-8000-0000000000e1';
const ADDRESS = 'soporte@acme.example.com';

const message = (id: string, extra = ''): string =>
  [`From: Cliente <cliente@example.org>`, `To: ${ADDRESS}`, `Subject: Hola`, `Message-ID: <${id}@example.org>`, ...(extra === '' ? [] : [extra]), '', 'Body'].join('\r\n');

describe('GmailMailbox (ADR-0048 §2) against a fake of the Gmail API', () => {
  const google = new FakeGoogle({ clientId: 'client-1', clientSecret: 'secret-1' });
  const sealer = new FakeSecretSealer();
  let mailbox: GmailMailbox;
  let access: MailboxAccess;

  beforeAll(async () => {
    await google.start();
  });
  afterAll(async () => {
    await google.stop();
  });
  beforeEach(async () => {
    const oauth = new GoogleOAuthClient({ clientId: 'client-1', clientSecret: 'secret-1', ...google.endpoints() });
    mailbox = new GmailMailbox({ oauth, sealer, gmailApiUrl: google.endpoints().gmailApiUrl, clock: new FakeClock(new Date()) });
    const refreshToken = (await sealer.seal(google.refreshTokenFor(ADDRESS), mailboxTokenContext(TEST_TENANT_ID, MAILBOX))).unwrap();
    access = { tenantId: TEST_TENANT_ID, mailboxId: MAILBOX, refreshToken };
  });

  it('starts at the current history id and says whose mailbox it is', async () => {
    const started = (await mailbox.start(access)).unwrap();
    expect(started.address).toBe(ADDRESS);
    expect(Number(started.cursor)).toBeGreaterThan(0);
  });

  it('reads what arrived since a cursor, across pages, and the messages taken out of spam', async () => {
    const { cursor } = (await mailbox.start(access)).unwrap();
    const a = google.deliver(ADDRESS, message('a'));
    const b = google.deliver(ADDRESS, message('b'));
    const spam = google.deliver(ADDRESS, message('c'), { labelIds: ['SPAM'] });
    google.notSpam(ADDRESS, spam.id);
    const changes = (await mailbox.changesSince(access, cursor)).unwrap();
    expect(changes.changes.map((change) => change.providerMessageId)).toEqual([a.id, b.id, spam.id]);
    expect(Number(changes.cursor)).toBeGreaterThan(Number(cursor));
    expect((await mailbox.changesSince(access, changes.cursor)).unwrap().changes).toEqual([]);
  });

  it('answers CURSOR_EXPIRED when Gmail no longer keeps the history, and resynchronizes the unprocessed inbox of the last days', async () => {
    const { cursor } = (await mailbox.start(access)).unwrap();
    const kept = google.deliver(ADDRESS, message('d'));
    const done = google.deliver(ADDRESS, message('e'));
    expect((await mailbox.markProcessed(access, done.id)).isOk()).toBe(true);
    google.expireHistory(ADDRESS);
    expect((await mailbox.changesSince(access, cursor)).unwrapErr()).toEqual({ kind: 'CURSOR_EXPIRED' });
    const resynced = (await mailbox.recent(access, 7)).unwrap();
    expect(resynced.changes.map((change) => change.providerMessageId)).toContain(kept.id);
    expect(resynced.changes.map((change) => change.providerMessageId)).not.toContain(done.id);
  });

  it('fetches a message with its bytes, its thread and the provider facts, and labels it processed once', async () => {
    const spam = google.deliver(ADDRESS, message('f'), { labelIds: ['SPAM'] });
    const fetched = (await mailbox.fetch(access, spam.id)).unwrap();
    expect(Buffer.from(fetched.raw).toString('utf8')).toContain('Message-ID: <f@example.org>');
    expect(fetched).toMatchObject({ providerMessageId: spam.id, threadId: spam.threadId, spam: true, sentByMailbox: false, processed: false });
    expect((await mailbox.markProcessed(access, spam.id)).isOk()).toBe(true);
    expect((await mailbox.markProcessed(access, spam.id)).isOk()).toBe(true);
    expect(google.labelsOf(ADDRESS, spam.id)).toContain('Tasuke/Procesado');
    expect((await mailbox.fetch(access, spam.id)).unwrap().processed).toBe(true);
    expect((await mailbox.fetch(access, 'missing')).unwrapErr()).toEqual({ kind: 'NOT_FOUND' });
  });

  it('sends in a thread through the upload endpoint, and reads back the Message-ID Gmail kept', async () => {
    const first = google.deliver(ADDRESS, message('g'));
    const raw = Buffer.from(['From: Soporte <soporte@acme.example.com>', 'To: cliente@example.org', 'Subject: Re: Hola', 'Message-ID: <IBU-1.abc@acme.example.com>', 'In-Reply-To: <g@example.org>', '', 'Hi'].join('\r\n'));
    const sent = (await mailbox.send(access, { raw, threadId: first.threadId })).unwrap();
    expect(sent).toMatchObject({ threadId: first.threadId, messageIdHeader: 'IBU-1.abc@acme.example.com' });
    expect(google.requests.some((request) => request.path === '/upload/gmail/v1/users/me/messages/send')).toBe(true);
    expect((await mailbox.findSent(access, 'IBU-1.abc@acme.example.com')).unwrap().unwrap().providerMessageId).toBe(sent.providerMessageId);
    expect((await mailbox.findSent(access, 'IBU-1.zzz@acme.example.com')).unwrap().isNone()).toBe(true);
  });

  it('reports the Message-ID Gmail put instead of ours, when it replaces it', async () => {
    google.rewriteMessageId = true;
    try {
      const raw = Buffer.from(['To: cliente@example.org', 'Subject: x', 'Message-ID: <IBU-2.abc@acme.example.com>', '', 'Hi'].join('\r\n'));
      const sent = (await mailbox.send(access, { raw, threadId: null })).unwrap();
      expect(sent.messageIdHeader).toMatch(/@mail\.gmail\.com$/);
      expect((await mailbox.findSent(access, 'IBU-2.abc@acme.example.com')).unwrap().isNone()).toBe(true);
    } finally {
      google.rewriteMessageId = false;
    }
  });

  it.each<[string, number, unknown, unknown]>([
    ['an invalid recipient', 400, { error: { code: 400, message: 'Invalid To header' } }, { kind: 'REJECTED', reason: 'RECIPIENT_REJECTED' }],
    ['a refused message', 400, { error: { code: 400, message: 'Message too large' } }, { kind: 'REJECTED', reason: 'MESSAGE_REJECTED' }],
    ['a rate limit', 429, { error: { code: 429 } }, { kind: 'UNAVAILABLE' }],
    ['a quota', 403, { error: { code: 403, errors: [{ reason: 'dailyLimitExceeded' }] } }, { kind: 'UNAVAILABLE' }],
    ['a server error', 503, { error: { code: 503 } }, { kind: 'UNAVAILABLE' }],
  ])('maps %s on send', async (_, status, body, expected) => {
    google.failNext('POST', /messages\/send$/, status, 1, body);
    const raw = Buffer.from(['To: cliente@example.org', 'Subject: x', '', 'Hi'].join('\r\n'));
    expect((await mailbox.send(access, { raw, threadId: null })).unwrapErr()).toEqual(expected);
  });

  it('honours Retry-After as the time to come back', async () => {
    const clock = new FakeClock(new Date('2026-10-12T10:00:00.000Z'));
    const timed = new GmailMailbox({ oauth: new GoogleOAuthClient({ clientId: 'client-1', clientSecret: 'secret-1', ...google.endpoints() }), sealer, gmailApiUrl: google.endpoints().gmailApiUrl, clock });
    google.failNext('GET', /\/profile$/, 503, 1, { error: { code: 503 } }, { 'retry-after': '120' });
    expect((await timed.start(access)).unwrapErr()).toEqual({ kind: 'UNAVAILABLE', retryAt: new Date('2026-10-12T10:02:00.000Z') });
    google.failNext('GET', /\/profile$/, 429, 1, { error: { code: 429 } });
    expect((await timed.start(access)).unwrapErr()).toEqual({ kind: 'UNAVAILABLE' }); // none said: the caller's own backoff
  });

  it('resumes a history longer than one run can read from where it stopped, never from the start again', async () => {
    const short = new GmailMailbox({ oauth: new GoogleOAuthClient({ clientId: 'client-1', clientSecret: 'secret-1', ...google.endpoints() }), sealer, gmailApiUrl: google.endpoints().gmailApiUrl, clock: new FakeClock(new Date()), historyPages: 2 });
    const { cursor } = (await short.start(access)).unwrap();
    const ids = ['1', '2', '3', '4', '5', '6'].map((n) => google.deliver(ADDRESS, message(`backlog-${n}`)).id);
    const first = (await short.changesSince(access, cursor)).unwrap();
    expect(first.changes.map((change) => change.providerMessageId)).toEqual(ids.slice(0, 4));
    expect(first.cursor).not.toBe(cursor);
    const second = (await short.changesSince(access, first.cursor)).unwrap();
    expect(second.changes.map((change) => change.providerMessageId)).toEqual(ids.slice(4));
  });

  it('quarantines a message under Tasuke/Error, and the bounded resync does not read it again', async () => {
    const poison = google.deliver(ADDRESS, message('poison'));
    const fine = google.deliver(ADDRESS, message('fine'));
    expect((await mailbox.markQuarantined(access, poison.id)).isOk()).toBe(true);
    expect(google.labelsOf(ADDRESS, poison.id)).toContain('Tasuke/Error');
    const ids = (await mailbox.recent(access, 7)).unwrap().changes.map((change) => change.providerMessageId);
    expect(ids).toContain(fine.id);
    expect(ids).not.toContain(poison.id);
  });

  it('takes only a label-not-found answer for a deleted label: any other refusal of the message is answered as it is, the label kept', async () => {
    const one = google.deliver(ADDRESS, message('kept-1'));
    expect((await mailbox.markProcessed(access, one.id)).isOk()).toBe(true);
    const lookups = (): number => google.requests.filter((request) => request.path.endsWith('/labels')).length;
    const before = lookups();
    google.failNext('POST', /\/modify$/, 400, 1, { error: { code: 400, message: 'Invalid id value' } });
    expect((await mailbox.markProcessed(access, google.deliver(ADDRESS, message('kept-2')).id)).unwrapErr()).toEqual({ kind: 'UNAVAILABLE' });
    expect(lookups()).toBe(before); // the label it knows is still right: not looked up again
  });

  it('finds the processed label again when a person deleted it in Gmail', async () => {
    const one = google.deliver(ADDRESS, message('label-1'));
    expect((await mailbox.markProcessed(access, one.id)).isOk()).toBe(true);
    google.deleteLabel(ADDRESS, 'Tasuke/Procesado');
    const two = google.deliver(ADDRESS, message('label-2'));
    expect((await mailbox.markProcessed(access, two.id)).isOk()).toBe(true);
    expect(google.labelsOf(ADDRESS, two.id)).toContain('Tasuke/Procesado');
  });

  it('answers REVOKED once Google revoked the token (a password change), on the next call', async () => {
    expect((await mailbox.start(access)).isOk()).toBe(true);
    google.revoke(ADDRESS);
    expect((await mailbox.start(access)).unwrapErr()).toEqual({ kind: 'REVOKED' });
  });

  it('refreshes an access token Gmail refused once, and answers UNAVAILABLE when the token endpoint is down', async () => {
    expect((await mailbox.start(access)).isOk()).toBe(true);
    google.failNext('GET', /\/profile$/, 401, 1);
    expect((await mailbox.start(access)).isOk()).toBe(true);
    const fresh = new GmailMailbox({ oauth: new GoogleOAuthClient({ clientId: 'client-1', clientSecret: 'secret-1', ...google.endpoints() }), sealer, gmailApiUrl: google.url, clock: new FakeClock(new Date()) });
    google.failNext('POST', /^\/token$/, 503, 1);
    expect((await fresh.start(access)).unwrapErr().kind).toBe('UNAVAILABLE');
  });

  it('never opens a token sealed for another mailbox', async () => {
    const other = { ...access, refreshToken: (await sealer.seal('1//x', mailboxTokenContext(TEST_TENANT_ID, '00000000-0000-7000-8000-0000000000e2'))).unwrap() };
    await expect(mailbox.start(other)).rejects.toThrow();
  });

  // ADR-0191 §7: what it takes to move the mail of an erased ticket to the trash.
  describe('the trash', () => {
    it('finds by their Message-ID the mails that are not in the trash, spam too, in one call', async () => {
      const inbox = google.deliver(ADDRESS, message('t1'));
      const spam = google.deliver(ADDRESS, message('t2'), { labelIds: ['SPAM'] });
      const trashed = google.deliver(ADDRESS, message('t3'));
      expect((await mailbox.trashMessage(access, trashed.id)).isOk()).toBe(true);
      google.requests.length = 0;
      const found = (await mailbox.findUntrashed(access, ['t1@example.org', '<t2@example.org>', 't3@example.org', 'none@example.org'])).unwrap();
      expect(found).toEqual([
        { providerMessageId: inbox.id, threadId: inbox.threadId },
        { providerMessageId: spam.id, threadId: spam.threadId },
      ]);
      expect(google.requests.filter((request) => request.path === '/gmail/v1/users/me/messages')).toHaveLength(1);
      expect((await mailbox.findUntrashed(access, [])).unwrap()).toEqual([]);
      google.searchPage = 1;
      expect((await mailbox.findUntrashed(access, ['t1@example.org', 't3@example.org', 't2@example.org'])).unwrap()).toHaveLength(found.length); // what is on another page is not gone
    });

    it('reads the mails of a thread, moves a thread or one mail to the trash, and takes what is not there as done', async () => {
      const first = google.deliver(ADDRESS, message('u1'));
      const second = google.deliver(ADDRESS, message('u2'), { threadId: first.threadId });
      expect((await mailbox.trashMessage(access, second.id)).isOk()).toBe(true);
      expect((await mailbox.thread(access, first.threadId)).unwrap()).toEqual([
        { providerMessageId: first.id, messageIdHeader: 'u1@example.org', trashed: false },
        { providerMessageId: second.id, messageIdHeader: 'u2@example.org', trashed: true },
      ]);
      expect((await mailbox.trashThread(access, first.threadId)).isOk()).toBe(true);
      expect(google.inTrash(ADDRESS)).toEqual(expect.arrayContaining([first.id, second.id]));
      expect((await mailbox.trashThread(access, 'gone')).isOk()).toBe(true);
      expect((await mailbox.trashMessage(access, 'gone')).isOk()).toBe(true);
      expect((await mailbox.thread(access, 'gone')).unwrap()).toEqual([]);
    });

    it('does not take in again a mail that left spam for the trash, and does take the next mail of the customer in that thread', async () => {
      const spam = google.deliver(ADDRESS, message('v1'), { labelIds: ['SPAM'] });
      const { cursor } = (await mailbox.start(access)).unwrap();
      expect((await mailbox.trashThread(access, spam.threadId)).isOk()).toBe(true);
      const after = (await mailbox.changesSince(access, cursor)).unwrap();
      expect(after.changes).toEqual([]);
      const next = google.deliver(ADDRESS, message('v2'), { threadId: spam.threadId });
      expect((await mailbox.changesSince(access, after.cursor)).unwrap().changes).toEqual([{ providerMessageId: next.id }]);
    });

    it('tells apart a refused token, a missing permission, a service that asks to wait and one that is down', async () => {
      const trash = () => mailbox.trashThread(access, 'any');
      const fail = (status: number, body?: unknown, headers?: Record<string, string>) => google.failNext('POST', /\/trash$/, status, status === 401 ? 2 : 1, body, headers);
      fail(403, { error: { code: 403, errors: [{ reason: 'insufficientPermissions' }] } });
      expect((await trash()).unwrapErr()).toEqual({ kind: 'FORBIDDEN' });
      fail(403, { error: { code: 403, errors: [{ reason: 'userRateLimitExceeded' }] } });
      expect((await trash()).unwrapErr()).toEqual({ kind: 'THROTTLED' });
      fail(429, undefined, { 'retry-after': '120' });
      expect((await trash()).unwrapErr()).toMatchObject({ kind: 'THROTTLED', retryAt: expect.any(Date) as unknown });
      fail(503);
      expect((await trash()).unwrapErr()).toEqual({ kind: 'UNAVAILABLE' });
      fail(401);
      expect((await trash()).unwrapErr()).toEqual({ kind: 'REVOKED' });
    });
  });
});
