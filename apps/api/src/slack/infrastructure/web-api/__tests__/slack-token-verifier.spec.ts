import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeSlackServer } from '../../../../../test/support/fake-slack-server.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { SlackTokensRejectedError, SlackUnavailableError } from '../../../domain/slack.errors.js';
import { WebApiSlackTokenVerifier } from '../slack-token-verifier.js';
import { SlackWebClients } from '../slack-web-clients.js';

const BOT = 'xoxb-test-bot';
const APP = 'xapp-test-app';

/** ADR-0054 §3 against a fake of Slack's Web API: `auth.test` with the bot token and a connection opening with the app-level one. */
describe('WebApiSlackTokenVerifier', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: APP, team: { id: 'T0042', name: 'Acme' }, botUserId: 'U0TASUKE' });
  let verifier: WebApiSlackTokenVerifier;

  beforeAll(async () => {
    await slack.start();
    verifier = new WebApiSlackTokenVerifier(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 2_000 }));
  });
  afterAll(async () => {
    await slack.stop();
  });
  beforeEach(() => slack.reset());

  it('answers the workspace of a bot token that works', async () => {
    expect(expectOk(await verifier.verifyBotToken(BOT))).toEqual({ teamId: 'T0042', teamName: 'Acme', botUserId: 'U0TASUKE' });
    expect(slack.calls).toEqual([expect.objectContaining({ method: 'auth.test', token: BOT })]);
  });

  it('opens a connection with the app-level token, which proves it carries connections:write', async () => {
    expectOk(await verifier.verifyAppToken(APP));
    expect(slack.calls).toEqual([expect.objectContaining({ method: 'apps.connections.open', token: APP })]);
  });

  it('says which token Slack rejected', async () => {
    expect(expectErr(await verifier.verifyBotToken('xoxb-revoked'), SlackTokensRejectedError).field).toBe('botToken');
    expect(expectErr(await verifier.verifyAppToken('xapp-revoked'), SlackTokensRejectedError).field).toBe('appToken');
  });

  it('treats a fault of Slack, a rate limit or no answer at all as Slack being unavailable, without retrying', async () => {
    slack.fail('auth.test', 'internal_error');
    expectErr(await verifier.verifyBotToken(BOT), SlackUnavailableError);
    slack.rateLimit('apps.connections.open', 30);
    expectErr(await verifier.verifyAppToken(APP), SlackUnavailableError);
    expect(slack.calls).toHaveLength(2);

    const unreachable = new WebApiSlackTokenVerifier(new SlackWebClients({ apiUrl: 'http://127.0.0.1:9/api/', timeoutMs: 500 }));
    expectErr(await unreachable.verifyBotToken(BOT), SlackUnavailableError);
  });
});
