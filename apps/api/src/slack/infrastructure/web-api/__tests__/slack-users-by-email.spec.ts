import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeSlackServer } from '../../../../../test/support/fake-slack-server.js';
import { WebApiSlackUsersByEmail } from '../slack-users-by-email.js';
import { SlackWebClients } from '../slack-web-clients.js';

const BOT = 'xoxb-test-bot';
const OWN_TEAM = 'T0OWN';

/** What `users.lookupByEmail` answers for a person of a workspace. */
const person = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({ ok: true, user: { id: 'U0ADA', team_id: OWN_TEAM, deleted: false, is_bot: false, ...overrides } });

/** ADR-0140 §3 against a fake of the Web API: `users.lookupByEmail` finds the Slack user of an agent, and only one of the installation's own workspace can receive a direct message. */
describe('WebApiSlackUsersByEmail', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: 'xapp-test' });
  let tokens: { botToken: string; appToken: string } | undefined;
  let users: WebApiSlackUsersByEmail;

  beforeAll(async () => {
    await slack.start();
    users = new WebApiSlackUsersByEmail(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 2_000 }), {
      tokens: () => tokens,
      current: () => ({ workspace: { teamId: OWN_TEAM, teamName: 'Acme', botUserId: 'U0BOT' }, connectedAt: new Date(0) }),
    });
  });
  afterAll(async () => {
    await slack.stop();
  });
  beforeEach(() => {
    slack.reset();
    tokens = { botToken: BOT, appToken: 'xapp-test' };
  });

  it('finds the user of the installation workspace by e-mail, asking with the bot token', async () => {
    slack.respond('users.lookupByEmail', person());

    expect(await users.userOfEmail('ada@acme.example.com')).toEqual({ status: 'FOUND', userId: 'U0ADA' });
    expect(slack.calls.map(({ method, token, body }) => ({ method, token, email: body['email'] }))).toEqual([{ method: 'users.lookupByEmail', token: BOT, email: 'ada@acme.example.com' }]);
  });

  it('finds nobody when Slack has no user with that e-mail', async () => {
    slack.fail('users.lookupByEmail', 'users_not_found');

    expect(await users.userOfEmail('nobody@acme.example.com')).toEqual({ status: 'NOT_FOUND' });
  });

  it.each([
    ['another workspace (Slack Connect: never a direct message)', person({ team_id: 'T0OTHER' })],
    ['a user that does not say its workspace', person({ team_id: undefined })],
    ['a deleted user', person({ deleted: true })],
    ['a bot', person({ is_bot: true })],
    ['an answer without a user', { ok: true }],
  ])('finds nobody for %s', async (_, answer) => {
    slack.respond('users.lookupByEmail', answer);

    expect(await users.userOfEmail('ada@acme.example.com')).toEqual({ status: 'NOT_FOUND' });
  });

  it('is unavailable, and decides nothing, while Slack is not reached, rate limits, refuses the token or fails', async () => {
    slack.rateLimit('users.lookupByEmail', 3);
    expect(await users.userOfEmail('ada@acme.example.com')).toEqual({ status: 'UNAVAILABLE' });
    slack.fail('users.lookupByEmail', 'invalid_auth');
    expect(await users.userOfEmail('ada@acme.example.com')).toEqual({ status: 'UNAVAILABLE' });
    slack.fail('users.lookupByEmail', 'internal_error');
    expect(await users.userOfEmail('ada@acme.example.com')).toEqual({ status: 'UNAVAILABLE' });
  });

  it('is unavailable, without calling Slack, while no Slack app is connected', async () => {
    tokens = undefined;

    expect(await users.userOfEmail('ada@acme.example.com')).toEqual({ status: 'UNAVAILABLE' });
    expect(slack.calls).toHaveLength(0);
  });
});
