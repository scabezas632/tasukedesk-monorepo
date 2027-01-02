import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeSlackServer } from '../../../../../test/support/fake-slack-server.js';
import { WebApiSlackPoster } from '../slack-poster.js';
import { SlackWebClients } from '../slack-web-clients.js';

const BOT = 'xoxb-test-bot';
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const SINCE = new Date('2025-01-01T00:00:00.000Z');

/** ADR-0054 §8 against a fake of the Web API: a post, its thread, a 429 with its Retry-After, and the refusals a retry cannot fix. */
describe('WebApiSlackPoster', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: 'xapp-test' });
  let tokens: { botToken: string; appToken: string } | undefined;
  let poster: WebApiSlackPoster;

  beforeAll(async () => {
    await slack.start();
    poster = new WebApiSlackPoster(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 2_000 }), { tokens: () => tokens });
  });
  afterAll(async () => {
    await slack.stop();
  });
  beforeEach(() => {
    slack.reset();
    tokens = { botToken: BOT, appToken: 'xapp-test' };
    slack.addChannel({ id: 'C0SUPPORT', name: 'soporte' });
    slack.addChannel({ id: 'C0OUT', name: 'fuera', isMember: false });
  });

  it('posts a parent and a reply in its thread', async () => {
    const parent = await poster.post({ channelId: 'C0SUPPORT', ticketId: TICKET, threadTs: undefined, text: '*AAA-7*' });
    expect(parent).toEqual({ kind: 'POSTED', ts: '1760000000.000001' });
    await poster.post({ channelId: 'C0SUPPORT', ticketId: TICKET, threadTs: '1760000000.000001', text: 'reply' });

    expect(slack.posts.map((post) => [post.channel, post.threadTs ?? null, post.text])).toEqual([
      ['C0SUPPORT', null, '*AAA-7*'],
      ['C0SUPPORT', '1760000000.000001', 'reply'],
    ]);
    expect(slack.calls[0]?.token).toBe(BOT);
  });

  // ADR-0070 §3: an `@channel` or `@here` typed as text never notifies, whatever Slack's default becomes; links are not unfurled.
  it('posts with mrkdwn on, names never linked and nothing unfurled', async () => {
    await poster.post({ channelId: 'C0SUPPORT', ticketId: TICKET, threadTs: undefined, text: 'Ping @channel' });

    expect(slack.calls[0]?.body).toMatchObject({ mrkdwn: 'true', link_names: 'false', unfurl_links: 'false', unfurl_media: 'false' });
    expect(slack.calls[0]?.body).not.toHaveProperty('parse');
  });

  it('answers the wait a 429 asks for, without retrying by itself', async () => {
    slack.rateLimit('chat.postMessage', 7);

    expect(await poster.post({ channelId: 'C0SUPPORT', ticketId: TICKET, threadTs: undefined, text: 'x' })).toEqual({ kind: 'RATE_LIMITED', retryAfterSeconds: 7 });
    expect(slack.calls).toHaveLength(1);
  });

  it('tells a refusal no retry fixes from a fault of Slack', async () => {
    expect(await poster.post({ channelId: 'C0OUT', ticketId: TICKET, threadTs: undefined, text: 'x' })).toEqual({ kind: 'REFUSED', code: 'not_in_channel' });
    expect(await poster.post({ channelId: 'C0GONE', ticketId: TICKET, threadTs: undefined, text: 'x' })).toEqual({ kind: 'REFUSED', code: 'channel_not_found' });
    slack.fail('chat.postMessage', 'internal_error');
    expect(await poster.post({ channelId: 'C0SUPPORT', ticketId: TICKET, threadTs: undefined, text: 'x' })).toEqual({ kind: 'UNAVAILABLE' });
    tokens = undefined;
    expect(await poster.post({ channelId: 'C0SUPPORT', ticketId: TICKET, threadTs: undefined, text: 'x' })).toEqual({ kind: 'REFUSED', code: 'not_connected' });
  });

  describe('a post Slack may have taken without answering', () => {
    it('marks a parent with its ticket (message metadata), and a reply apart, with the message it mirrors when it does', async () => {
      await poster.post({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: undefined, text: 'parent' });
      await poster.post({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: '1760000000.000001', text: 'reply' });
      await poster.post({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: '1760000000.000001', text: 'reply', messageId: 'm1' });

      expect(slack.posts.map((post) => post.metadata)).toEqual([
        { event_type: 'tasuke_ticket_thread', event_payload: { ticket_id: TICKET } },
        { event_type: 'tasuke_ticket_reply', event_payload: { ticket_id: TICKET } },
        { event_type: 'tasuke_ticket_reply', event_payload: { ticket_id: TICKET, message_id: 'm1' } },
      ]);
    });

    it('is uncertain, never unavailable, when the answer does not come in time or comes without a ts', async () => {
      const impatient = new WebApiSlackPoster(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 100 }), { tokens: () => tokens });
      slack.delay('chat.postMessage', 400);
      expect(await impatient.post({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: undefined, text: 'x' })).toEqual({ kind: 'UNCERTAIN' });
      expect(slack.posts).toHaveLength(1);

      slack.respond('chat.postMessage', { ok: true });
      expect(await poster.post({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: undefined, text: 'x' })).toEqual({ kind: 'UNCERTAIN' });
    });

    it('is unavailable when Slack could not even be reached (nothing was sent)', async () => {
      const closed = createServer();
      await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
      const { port } = closed.address() as AddressInfo;
      await new Promise<void>((resolve) => closed.close(() => resolve()));
      const unreachable = new WebApiSlackPoster(new SlackWebClients({ apiUrl: `http://127.0.0.1:${port}/api/`, timeoutMs: 1_000 }), { tokens: () => tokens });

      expect(await unreachable.post({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: undefined, text: 'x' })).toEqual({ kind: 'UNAVAILABLE' });
    });

    it('finds the parent of a ticket again in the channel by its mark, and only that one', async () => {
      await poster.post({ ticketId: '00000000-0000-7000-8000-0000000000c2', channelId: 'C0SUPPORT', threadTs: undefined, text: 'other ticket' });
      const parent = await poster.post({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: undefined, text: 'parent' });
      await poster.post({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: parent.kind === 'POSTED' ? parent.ts : '', text: 'a reply' });

      expect(await poster.findParent('C0SUPPORT', TICKET, SINCE)).toEqual(parent.kind === 'POSTED' ? { kind: 'FOUND', ts: parent.ts } : undefined);
      expect(await poster.findParent('C0SUPPORT', '00000000-0000-7000-8000-0000000000c9', SINCE)).toEqual({ kind: 'ABSENT' });
      slack.fail('conversations.history', 'internal_error');
      expect(await poster.findParent('C0SUPPORT', TICKET, SINCE)).toEqual({ kind: 'UNAVAILABLE' });
    });
  });

  // ADR-0118 §12: a parent is edited in place (`chat.update`) when the shared custom field values change, keeping its mark so it can still be found again.
  describe('an edit of a parent', () => {
    it('replaces the text and the blocks of the parent, keeps its mark, never links names and posts nothing new', async () => {
      const parent = await poster.post({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: undefined, text: 'before' });
      const ts = parent.kind === 'POSTED' ? parent.ts : '';
      const blocks = [{ type: 'section', text: { type: 'mrkdwn', text: 'after' } }];

      expect(await poster.update({ ticketId: TICKET, channelId: 'C0SUPPORT', ts, text: 'after', blocks })).toEqual({ kind: 'POSTED', ts });

      expect(slack.posts).toHaveLength(1);
      expect(slack.posts[0]).toMatchObject({ ts, text: 'after', blocks, metadata: { event_type: 'tasuke_ticket_thread', event_payload: { ticket_id: TICKET } } });
      expect(slack.updates.map((edit) => [edit.channel, edit.ts])).toEqual([['C0SUPPORT', ts]]);
      expect(slack.calls.at(-1)).toMatchObject({ method: 'chat.update', token: BOT, body: { link_names: 'false' } });
    });

    it('tells a parent that is gone from a 429 and from a fault of Slack', async () => {
      expect(await poster.update({ ticketId: TICKET, channelId: 'C0SUPPORT', ts: '1760000000.999999', text: 'x' })).toEqual({ kind: 'REFUSED', code: 'message_not_found' });
      slack.rateLimit('chat.update', 4);
      expect(await poster.update({ ticketId: TICKET, channelId: 'C0SUPPORT', ts: '1', text: 'x' })).toEqual({ kind: 'RATE_LIMITED', retryAfterSeconds: 4 });
      slack.fail('chat.update', 'internal_error');
      expect(await poster.update({ ticketId: TICKET, channelId: 'C0SUPPORT', ts: '1', text: 'x' })).toEqual({ kind: 'UNAVAILABLE' });
      tokens = undefined;
      expect(await poster.update({ ticketId: TICKET, channelId: 'C0SUPPORT', ts: '1', text: 'x' })).toEqual({ kind: 'REFUSED', code: 'not_connected' });
    });
  });
});
