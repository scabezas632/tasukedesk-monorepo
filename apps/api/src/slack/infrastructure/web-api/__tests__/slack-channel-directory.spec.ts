import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeSlackServer } from '../../../../../test/support/fake-slack-server.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { SlackNotConnectedError, SlackUnavailableError } from '../../../domain/slack.errors.js';
import { WebApiSlackChannelDirectory } from '../slack-channel-directory.js';
import { SlackWebClients } from '../slack-web-clients.js';

const BOT = 'xoxb-test-bot';

/** The channels of the connected workspace against a fake of the Web API: `conversations.list` and `conversations.info` with the bot token. */
describe('WebApiSlackChannelDirectory', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: 'xapp-test' });
  let tokens: { botToken: string; appToken: string } | undefined;
  let directory: WebApiSlackChannelDirectory;

  beforeAll(async () => {
    await slack.start();
    directory = new WebApiSlackChannelDirectory(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 2_000 }), { tokens: () => tokens });
  });
  afterAll(async () => {
    await slack.stop();
  });
  beforeEach(() => {
    slack.reset();
    tokens = { botToken: BOT, appToken: 'xapp-test' };
    slack.addChannel({ id: 'C0SUPPORT', name: 'soporte' });
    slack.addChannel({ id: 'G0PRIVATE', name: 'privado', isPrivate: true });
    slack.addChannel({ id: 'C0SHARED', name: 'compartido', isExtShared: true });
    slack.addChannel({ id: 'C0NOTMEMBER', name: 'general', isMember: false });
    slack.addChannel({ id: 'C0ARCHIVED', name: 'viejo', isArchived: true });
  });

  it('reads every page of a large workspace, forwarding each cursor and stopping on an empty one', async () => {
    slack.paginate(2);

    expect(expectOk(await directory.memberChannels()).map((channel) => channel.id)).toEqual(['C0SUPPORT', 'G0PRIVATE', 'C0SHARED']);
    expect(slack.calls.map((call) => call.body['cursor'] ?? null)).toEqual([null, '2']);
  });

  it('stops after twenty pages (4000 channels) instead of reading on', async () => {
    slack.reset();
    for (let n = 0; n < 25; n += 1) slack.addChannel({ id: `C0P${String(n).padStart(3, '0')}`, name: `canal-${n}` });
    slack.paginate(1);

    expect(expectOk(await directory.memberChannels())).toHaveLength(20);
    expect(slack.calls).toHaveLength(20);
  });

  it('lists the public and private channels the bot is a member of, the Slack Connect ones external', async () => {
    expect(expectOk(await directory.memberChannels())).toEqual([
      { id: 'C0SUPPORT', name: 'soporte', isPrivate: false, external: false },
      { id: 'G0PRIVATE', name: 'privado', isPrivate: true, external: false },
      { id: 'C0SHARED', name: 'compartido', isPrivate: false, external: true },
    ]);
    expect(slack.calls[0]).toMatchObject({ method: 'conversations.list', token: BOT, body: { types: 'public_channel,private_channel', exclude_archived: 'true' } });
  });

  it('finds one channel only when the bot is a member of it and it is not archived', async () => {
    expect(expectOk(await directory.memberChannel('C0SHARED')).unwrap()).toEqual({ id: 'C0SHARED', name: 'compartido', isPrivate: false, external: true });
    expect(expectOk(await directory.memberChannel('C0NOTMEMBER')).isNone()).toBe(true);
    expect(expectOk(await directory.memberChannel('C0ARCHIVED')).isNone()).toBe(true);
    expect(expectOk(await directory.memberChannel('C0UNKNOWN')).isNone()).toBe(true);
  });

  it('answers that Slack is not connected without tokens, and unavailable when it does not answer', async () => {
    tokens = undefined;
    expectErr(await directory.memberChannels(), SlackNotConnectedError);

    tokens = { botToken: BOT, appToken: 'xapp-test' };
    slack.fail('conversations.list', 'internal_error');
    expectErr(await directory.memberChannels(), SlackUnavailableError);
    slack.rateLimit('conversations.info', 5);
    expectErr(await directory.memberChannel('C0SUPPORT'), SlackUnavailableError);
  });

  it('tells a refused token and a refusal no retry fixes apart from a fault of Slack', async () => {
    slack.fail('conversations.info', 'invalid_auth');
    expectErr(await directory.memberChannel('C0SUPPORT'), SlackNotConnectedError);

    slack.fail('conversations.info', 'method_not_supported_for_channel_type');
    expect(expectOk(await directory.memberChannel('C0SUPPORT')).isNone()).toBe(true);

    slack.fail('conversations.info', 'internal_error');
    expectErr(await directory.memberChannel('C0SUPPORT'), SlackUnavailableError);
  });
});
