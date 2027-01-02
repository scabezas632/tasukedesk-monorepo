import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeSlackServer } from '../../../../../test/support/fake-slack-server.js';
import { WebApiSlackCleaner } from '../slack-cleaner.js';
import { SlackWebClients } from '../slack-web-clients.js';

const BOT = 'xoxb-test-bot';

/** ADR-0191 §7 against a fake of the Web API: a thread read page by page, a message deleted, and what each of Slack's answers means. */
describe('WebApiSlackCleaner', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: 'xapp-test' });
  let tokens: { botToken: string; appToken: string } | undefined;
  let cleaner: WebApiSlackCleaner;

  beforeAll(async () => {
    await slack.start();
    cleaner = new WebApiSlackCleaner(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 2_000 }), {
      tokens: () => tokens,
      current: () => ({ workspace: { teamId: 'T0FAKE', teamName: 'Acme', botUserId: 'U0BOT' }, connectedAt: new Date() }),
    });
  });
  afterAll(async () => {
    await slack.stop();
  });
  beforeEach(() => {
    slack.reset();
    tokens = { botToken: BOT, appToken: 'xapp-test' };
    slack.addChannel({ id: 'C1', name: 'soporte' });
  });

  const post = (threadTs: string | undefined, metadata?: Record<string, unknown>): string => {
    const ts = slack.write('C1', threadTs, 'U0BOT');
    slack.posts.splice(-1, 1, { ...slack.posts.at(-1)!, metadata });
    return ts;
  };

  it('reads a thread page by page, telling what the bot posted, what it marked and which message it mirrors', async () => {
    const parent = post(undefined, { event_type: 'tasuke_ticket_thread', event_payload: { ticket_id: 't' } });
    const old = post(parent);
    const marked = post(parent, { event_type: 'tasuke_ticket_reply', event_payload: { ticket_id: 't', message_id: 'm1' } });
    const person = slack.write('C1', parent, 'U0ADA');
    slack.paginateReplies(2);

    const first = await cleaner.replies('C1', parent, undefined);
    expect(first).toEqual({ kind: 'PAGE', messages: [{ ts: parent, ours: true, marked: true }, { ts: old, ours: true, marked: false }], nextCursor: marked });
    expect(await cleaner.replies('C1', parent, marked)).toEqual({
      kind: 'PAGE',
      messages: [{ ts: marked, ours: true, marked: true, messageId: 'm1' }, { ts: person, ours: false, marked: false }],
      nextCursor: undefined,
    });
  });

  it('leaves out the placeholder of a deleted parent', async () => {
    const parent = post(undefined);
    slack.write('C1', parent, 'U0ADA');

    expect(await cleaner.delete('C1', parent)).toEqual({ kind: 'DELETED' });

    const page = await cleaner.replies('C1', parent, undefined);
    expect(page.kind === 'PAGE' && page.messages.map((message) => message.ours)).toEqual([false]);
  });

  it.each([
    ['message_not_found', { kind: 'GONE' }],
    ['thread_not_found', { kind: 'GONE' }],
    ['channel_not_found', { kind: 'STOPPED', reason: 'NOT_ALLOWED' }],
    ['not_in_channel', { kind: 'STOPPED', reason: 'NOT_ALLOWED' }],
    ['cant_delete_message', { kind: 'STOPPED', reason: 'NOT_ALLOWED' }],
    ['missing_scope', { kind: 'STOPPED', reason: 'NOT_ALLOWED' }],
    ['is_archived', { kind: 'STOPPED', reason: 'NOT_ALLOWED' }],
    ['account_inactive', { kind: 'STOPPED', reason: 'DISCONNECTED' }],
    ['token_revoked', { kind: 'STOPPED', reason: 'DISCONNECTED' }],
    ['invalid_auth', { kind: 'STOPPED', reason: 'DISCONNECTED' }],
    ['ratelimited', { kind: 'LATER', retryAfterSeconds: 1 }],
  ])('reads %s, on both calls', async (error, expected) => {
    slack.fail('chat.delete', error);
    slack.fail('conversations.replies', error);

    expect(await cleaner.delete('C1', '1.1')).toEqual(expected);
    expect(await cleaner.replies('C1', '1.1', undefined)).toEqual(expected);
  });

  it('waits as long as a 429 says', async () => {
    slack.rateLimit('chat.delete', 30);

    expect(await cleaner.delete('C1', '1.1')).toEqual({ kind: 'LATER', retryAfterSeconds: 30 });
  });

  it('is disconnected without an app, and throws the code alone of anything it does not know', async () => {
    slack.fail('chat.delete', 'internal_error');
    await expect(cleaner.delete('C1', '1.1')).rejects.toThrow('Slack did not remove a message: internal_error');
    tokens = undefined;
    expect(await cleaner.delete('C1', '1.1')).toEqual({ kind: 'STOPPED', reason: 'DISCONNECTED' });
    expect(await cleaner.replies('C1', '1.1', undefined)).toEqual({ kind: 'STOPPED', reason: 'DISCONNECTED' });
  });
});
