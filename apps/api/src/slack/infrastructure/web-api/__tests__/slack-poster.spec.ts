import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeSlackServer } from '../../../../../test/support/fake-slack-server.js';
import { WebApiSlackPoster } from '../slack-poster.js';
import { SlackWebClients } from '../slack-web-clients.js';

const BOT = 'xoxb-test-bot';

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
    const parent = await poster.post({ channelId: 'C0SUPPORT', threadTs: undefined, text: '*AAA-7*' });
    expect(parent).toEqual({ kind: 'POSTED', ts: '1760000000.000001' });
    await poster.post({ channelId: 'C0SUPPORT', threadTs: '1760000000.000001', text: 'reply' });

    expect(slack.posts.map((post) => [post.channel, post.threadTs ?? null, post.text])).toEqual([
      ['C0SUPPORT', null, '*AAA-7*'],
      ['C0SUPPORT', '1760000000.000001', 'reply'],
    ]);
    expect(slack.calls[0]?.token).toBe(BOT);
  });

  it('answers the wait a 429 asks for, without retrying by itself', async () => {
    slack.rateLimit('chat.postMessage', 7);

    expect(await poster.post({ channelId: 'C0SUPPORT', threadTs: undefined, text: 'x' })).toEqual({ kind: 'RATE_LIMITED', retryAfterSeconds: 7 });
    expect(slack.calls).toHaveLength(1);
  });

  it('tells a refusal no retry fixes from a fault of Slack', async () => {
    expect(await poster.post({ channelId: 'C0OUT', threadTs: undefined, text: 'x' })).toEqual({ kind: 'REFUSED', code: 'not_in_channel' });
    expect(await poster.post({ channelId: 'C0GONE', threadTs: undefined, text: 'x' })).toEqual({ kind: 'REFUSED', code: 'channel_not_found' });
    slack.fail('chat.postMessage', 'internal_error');
    expect(await poster.post({ channelId: 'C0SUPPORT', threadTs: undefined, text: 'x' })).toEqual({ kind: 'UNAVAILABLE' });
    tokens = undefined;
    expect(await poster.post({ channelId: 'C0SUPPORT', threadTs: undefined, text: 'x' })).toEqual({ kind: 'REFUSED', code: 'not_connected' });
  });
});
