import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeSlackServer } from '../../../../../test/support/fake-slack-server.js';
import { WebApiSlackDirectMessagePoster } from '../slack-direct-message-poster.js';
import { SlackWebClients } from '../slack-web-clients.js';

const BOT = 'xoxb-test-bot';
const BLOCKS = [{ type: 'section', text: { type: 'mrkdwn', text: '*hi*' } }];

/** ADR-0140 §3, §5: `chat.postMessage` to a Slack user's id, against a fake of the Web API. */
describe('WebApiSlackDirectMessagePoster', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: 'xapp-test' });
  let tokens: { botToken: string; appToken: string } | undefined;
  let poster: WebApiSlackDirectMessagePoster;

  beforeAll(async () => {
    await slack.start();
    poster = new WebApiSlackDirectMessagePoster(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 2_000 }), { tokens: () => tokens });
  });
  afterAll(async () => {
    await slack.stop();
  });
  beforeEach(() => {
    slack.reset();
    tokens = { botToken: BOT, appToken: 'xapp-test' };
    slack.addChannel({ id: 'U0ADA', name: 'ada-dm' });
  });

  it('posts the text and blocks with the user id as the channel, never as a thread nor with a thread mark', async () => {
    expect(await poster.post({ slackUserId: 'U0ADA', text: 'hi', blocks: BLOCKS })).toEqual({ kind: 'POSTED', ts: expect.any(String), channelId: 'D0ADA' });

    expect(slack.posts).toHaveLength(1);
    expect(slack.posts[0]).toMatchObject({ channel: 'U0ADA', text: 'hi', blocks: BLOCKS });
    expect(slack.posts[0]?.threadTs).toBeUndefined();
    expect(slack.posts[0]?.metadata).toBeUndefined();
  });

  it('answers a 429 with its Retry-After', async () => {
    slack.rateLimit('chat.postMessage', 7);

    expect(await poster.post({ slackUserId: 'U0ADA', text: 'hi', blocks: BLOCKS })).toEqual({ kind: 'RATE_LIMITED', retryAfterSeconds: 7 });
  });

  it('refuses for good what Slack rejects for good (channel_not_found) and without a connected app', async () => {
    expect(await poster.post({ slackUserId: 'U0GONE', text: 'hi', blocks: BLOCKS })).toEqual({ kind: 'REFUSED', code: 'channel_not_found' });

    tokens = undefined;
    expect(await poster.post({ slackUserId: 'U0ADA', text: 'hi', blocks: BLOCKS })).toEqual({ kind: 'REFUSED', code: 'not_connected' });
  });
});
