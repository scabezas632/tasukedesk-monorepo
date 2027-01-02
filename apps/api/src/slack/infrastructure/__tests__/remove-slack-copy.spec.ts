import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemorySlackDirectMessages } from '../../../../test/in-memory/in-memory-slack-direct-messages.js';
import { InMemorySlackThreads } from '../../../../test/in-memory/in-memory-slack-threads.js';
import { FakeSlackServer } from '../../../../test/support/fake-slack-server.js';
import { WebApiSlackCleaner } from '../web-api/slack-cleaner.js';
import { SlackWebClients } from '../web-api/slack-web-clients.js';
import { RemoveSlackCopy } from '../../application/remove-slack-copy.js';
import type { ExternalTrace } from '../../../privacy/domain/external-removal.js';

const NOW = new Date('2027-01-01T12:00:00.000Z');
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const BOT = 'xoxb-test-bot';
const REPLY = (messageId?: string) => ({ event_type: 'tasuke_ticket_reply', event_payload: { ticket_id: TICKET, ...(messageId === undefined ? {} : { message_id: messageId }) } });

/** ADR-0191 §7, S1: what Tasuke Desk posted about a ticket goes, what people wrote stays. */
describe('RemoveSlackCopy', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: 'xapp-test' });
  let connected: boolean;
  let clock: FakeClock;
  let threads: InMemorySlackThreads;
  let directMessages: InMemorySlackDirectMessages;
  let remove: RemoveSlackCopy;
  let parent: string;

  beforeAll(async () => {
    await slack.start();
  });
  afterAll(async () => {
    await slack.stop();
  });

  beforeEach(async () => {
    slack.reset();
    slack.addChannel({ id: 'C1', name: 'soporte' });
    slack.addChannel({ id: 'U0ADA', name: 'ada-dm' });
    connected = true;
    clock = new FakeClock(NOW);
    threads = new InMemorySlackThreads();
    directMessages = new InMemorySlackDirectMessages();
    const cleaner = new WebApiSlackCleaner(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 2_000 }), {
      tokens: () => (connected ? { botToken: BOT, appToken: 'xapp-test' } : undefined),
      current: () => ({ workspace: { teamId: 'T0FAKE', teamName: 'Acme', botUserId: 'U0BOT' }, connectedAt: NOW }),
    });
    remove = new RemoveSlackCopy({ threads, directMessages, cleaner, clock });
    parent = post(undefined, { event_type: 'tasuke_ticket_thread', event_payload: { ticket_id: TICKET } });
    await threads.claim(TICKET, 'C1', 'a', NOW);
    await threads.complete(TICKET, 'C1', 'a', parent, NOW);
  });

  const post = (threadTs: string | undefined, metadata?: Record<string, unknown>, channel = 'C1'): string => {
    const ts = slack.write(channel, threadTs, 'U0BOT');
    slack.posts.splice(-1, 1, { ...slack.posts.at(-1)!, metadata });
    return ts;
  };
  const whole = (position?: ExternalTrace) => remove.execute({ kind: 'THREAD', ticketId: TICKET, channelId: 'C1', ts: parent }, position);
  const texts = (...messageIds: string[]) => remove.execute({ kind: 'TEXTS', ticketId: TICKET, channelId: 'C1', ts: parent, messageIds });
  const left = (): string[] => slack.posts.map((posted) => posted.ts);

  it('deletes every message the bot posted, the parent last, and the thread stays removed', async () => {
    const first = post(parent, REPLY());
    const old = post(parent);

    expect(await whole()).toEqual({ kind: 'REMOVED', peopleWrote: false });

    expect(slack.deletes.map(({ ts }) => ts)).toEqual([first, old, parent]);
    expect(await threads.claim(TICKET, 'C1', 'b', NOW)).toEqual({ kind: 'REMOVED' });
  });

  it('leaves what people wrote, and says so, also when it is asked again', async () => {
    post(parent, REPLY());
    const person = slack.write('C1', parent, 'U0ADA');

    expect(await whole()).toEqual({ kind: 'REMOVED', peopleWrote: true });
    expect(left()).toEqual([person]);
    expect(await whole()).toEqual({ kind: 'REMOVED', peopleWrote: true });
    expect(slack.deletes).toHaveLength(2);
  });

  it('counts a thread or a message that is gone as removed, and a channel it cannot see as not', async () => {
    slack.posts.length = 0;
    expect(await whole()).toEqual({ kind: 'REMOVED', peopleWrote: false });
    slack.channels.delete('C1');
    // The same answer as for a private channel the bot was taken out of, where the messages are still there.
    expect(await whole()).toEqual({ kind: 'STOPPED', reason: 'NOT_ALLOWED' });
  });

  it('does at most 40 calls a run, and goes on with what is left', async () => {
    for (let n = 0; n < 50; n += 1) post(parent, REPLY());
    slack.paginateReplies(15);

    expect(await whole()).toMatchObject({ kind: 'LATER', at: new Date(NOW.getTime() + 60_000) });
    expect(slack.calls).toHaveLength(40);
    expect(await whole()).toEqual({ kind: 'REMOVED', peopleWrote: false });
    expect(left()).toEqual([]);
  });

  it('goes on from the page it was told to wait at, however much of what came before stays', async () => {
    const people = Array.from({ length: 45 }, () => slack.write('C1', parent, 'U0ADA'));
    post(parent, REPLY());
    slack.paginateReplies(1);

    const halted = await whole();
    expect(halted).toEqual({ kind: 'LATER', at: new Date(NOW.getTime() + 60_000), position: { at: people[39], peopleWrote: 'YES', unmarked: 'NO' } });
    expect(await whole((halted as { position: ExternalTrace }).position)).toEqual({ kind: 'REMOVED', peopleWrote: true });
    expect(left()).toEqual(people);
  });

  it('starts over when Slack does not know that page any more', async () => {
    slack.fail('conversations.replies', 'invalid_cursor');

    expect(await whole({ at: 'old', peopleWrote: 'NO', unmarked: 'NO' })).toEqual({ kind: 'LATER', at: new Date(NOW.getTime() + 60_000) });
    expect(await whole()).toEqual({ kind: 'REMOVED', peopleWrote: false });
  });

  it('deletes what it read before Slack asks to wait, and answers when to come back', async () => {
    for (let n = 0; n < 4; n += 1) post(parent, REPLY());
    slack.paginateReplies(3);
    slack.respond('conversations.replies', { ok: true, messages: [{ ts: slack.posts[1]!.ts, user: 'U0BOT' }], response_metadata: { next_cursor: 'x' } });
    slack.fail('conversations.replies', 'ratelimited');

    expect(await whole()).toEqual({ kind: 'LATER', at: new Date(NOW.getTime() + 1_000), position: { at: 'x', peopleWrote: 'NO', unmarked: 'NO' } });
    expect(slack.deletes).toHaveLength(1);
    expect(await threads.claim(TICKET, 'C1', 'b', NOW)).toEqual({ kind: 'REMOVED' }); // nothing is posted while it waits
  });

  it('stops when the bot may not, or is not connected', async () => {
    slack.addChannel({ id: 'C1', name: 'soporte', isMember: false });
    expect(await whole()).toEqual({ kind: 'STOPPED', reason: 'NOT_ALLOWED' });
    connected = false;
    expect(await whole()).toEqual({ kind: 'STOPPED', reason: 'DISCONNECTED' });
  });

  it('of some messages, deletes only their replies, never the parent, and leaves the thread open', async () => {
    const wanted = post(parent, REPLY('m1'));
    const other = post(parent, REPLY('m2'));
    const person = slack.write('C1', parent, 'U0ADA');

    expect(await texts('m1')).toEqual({ kind: 'REMOVED', peopleWrote: false });

    expect(slack.deletes.map(({ ts }) => ts)).toEqual([wanted]);
    expect(left()).toEqual([parent, other, person]);
    expect(await threads.find(TICKET, 'C1')).toBe(parent);
  });

  it('of some messages, says it cannot tell when a reply of ours has no mark, after deleting the ones it knows', async () => {
    const old = post(parent);
    post(parent, REPLY('m1'));

    expect(await texts('m1')).toEqual({ kind: 'STOPPED', reason: 'NOT_KNOWN' });
    expect(left()).toEqual([parent, old]);
  });

  it('deletes the direct messages about a ticket and forgets them, the ones sent after the copy was found too', async () => {
    const first = post(undefined, undefined, 'U0ADA');
    const second = post(undefined, undefined, 'U0ADA');
    await directMessages.record({ ticketId: TICKET, channelId: 'D0ADA', ts: first }, NOW);
    await directMessages.record({ ticketId: TICKET, channelId: 'D0ADA', ts: second }, NOW);
    await directMessages.record({ ticketId: TICKET, channelId: 'D0ADA', ts: '9.9' }, NOW); // deleted by hand

    expect(await remove.execute({ kind: 'DIRECT_MESSAGES', ticketId: TICKET })).toEqual({ kind: 'REMOVED', peopleWrote: false });

    expect(left()).toEqual([parent]);
    expect(await directMessages.ofTickets([TICKET])).toEqual([]);
  });

  it('keeps the direct messages it could not delete, and goes on from them', async () => {
    const first = post(undefined, undefined, 'U0ADA');
    await directMessages.record({ ticketId: TICKET, channelId: 'D0ADA', ts: first }, NOW);
    slack.fail('chat.delete', 'token_revoked');

    expect(await remove.execute({ kind: 'DIRECT_MESSAGES', ticketId: TICKET })).toEqual({ kind: 'STOPPED', reason: 'DISCONNECTED' });
    expect(await directMessages.ofTickets([TICKET])).toHaveLength(1);
  });

  it('deletes the other direct messages when Slack refuses one, and only that one is left to a person', async () => {
    const [first, second] = [post(undefined, undefined, 'U0ADA'), post(undefined, undefined, 'U0ADA')];
    for (const ts of [first, second]) await directMessages.record({ ticketId: TICKET, channelId: 'D0ADA', ts }, NOW);
    slack.fail('chat.delete', 'cant_delete_message');

    expect(await remove.execute({ kind: 'DIRECT_MESSAGES', ticketId: TICKET })).toEqual({ kind: 'STOPPED', reason: 'NOT_ALLOWED' });
    expect(await directMessages.ofTickets([TICKET])).toEqual([{ ticketId: TICKET, channelId: 'D0ADA', ts: first }]);
    expect(left()).not.toContain(second);
  });

  it('gets to the last direct message when Slack refuses more of them than one run asks for', async () => {
    const sent = Array.from({ length: 42 }, () => post(undefined, undefined, 'U0ADA'));
    for (const ts of sent) await directMessages.record({ ticketId: TICKET, channelId: 'D0ADA', ts }, NOW);
    for (let n = 0; n < 41; n += 1) slack.fail('chat.delete', 'cant_delete_message');
    const wanted = { kind: 'DIRECT_MESSAGES', ticketId: TICKET };

    const halted = await remove.execute(wanted);
    expect(halted).toMatchObject({ kind: 'LATER' });
    expect(await remove.execute(wanted, halted.kind === 'LATER' ? halted.position : undefined)).toEqual({ kind: 'STOPPED', reason: 'NOT_ALLOWED' });
    expect((await directMessages.ofTickets([TICKET])).map(({ ts }) => ts)).toEqual(sent.slice(0, 41));
  });

  it('refuses a trace it does not know', async () => {
    await expect(remove.execute({ kind: 'OTHER' })).rejects.toThrow();
  });
});
