import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeSlackServer } from '../../../../../test/support/fake-slack-server.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { SlackNotConnectedError, SlackUnavailableError } from '../../../domain/slack.errors.js';
import { WebApiSlackUserProfiles } from '../slack-user-profiles.js';
import { SlackWebClients } from '../slack-web-clients.js';

const BOT = 'xoxb-test-bot';

/** ADR-0054 §5 against a fake of the Web API: `users.info` gives the e-mail of a person, never of a bot or a deleted user. */
describe('WebApiSlackUserProfiles', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: 'xapp-test' });
  let tokens: { botToken: string; appToken: string } | undefined;
  let profiles: WebApiSlackUserProfiles;

  beforeAll(async () => {
    await slack.start();
    profiles = new WebApiSlackUserProfiles(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 2_000 }), { tokens: () => tokens });
  });
  afterAll(async () => {
    await slack.stop();
  });
  beforeEach(() => {
    slack.reset();
    tokens = { botToken: BOT, appToken: 'xapp-test' };
    slack.addUser({ id: 'U0ADA', email: 'ada@acme.example.com' });
    slack.addUser({ id: 'U0GONE', email: 'gone@acme.example.com', deleted: true });
    slack.addUser({ id: 'U0BOT', email: 'bot@acme.example.com', isBot: true });
  });

  it('gives the e-mail of a person of the workspace', async () => {
    expect(expectOk(await profiles.emailOf('U0ADA'))).toBe('ada@acme.example.com');
    expect(slack.calls[0]).toMatchObject({ method: 'users.info', token: BOT, body: { user: 'U0ADA' } });
  });

  it.each(['U0GONE', 'U0BOT', 'U0UNKNOWN'])('gives none for %s', async (user) => {
    expect(expectOk(await profiles.emailOf(user))).toBeUndefined();
  });

  it('says when Slack is not connected or does not answer', async () => {
    slack.fail('users.info', 'internal_error');
    expectErr(await profiles.emailOf('U0ADA'), SlackUnavailableError);
    tokens = undefined;
    expectErr(await profiles.emailOf('U0ADA'), SlackNotConnectedError);
  });
});
