import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeSlackServer } from '../../../../../test/support/fake-slack-server.js';
import { TenantId } from '../../../../shared/kernel/tenant-id.js';
import type { SlackHomeView } from '../../../application/ports/slack-home.js';
import { WebApiSlackHomePublisher } from '../slack-home-publisher.js';
import { SlackWebClients } from '../slack-web-clients.js';

const BOT = 'xoxb-test-bot';
const TENANT = TenantId('00000000-0000-7000-8000-0000000000a1');
const VIEW: SlackHomeView = { type: 'home', blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Mis tickets' } }] };

/** ADR-0074 §5 against a fake of the Web API: `views.publish` for one user, a stale hash, a 429 with its Retry-After, and the failures in between. */
describe('WebApiSlackHomePublisher', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: 'xapp-test' });
  let tokens: { botToken: string; appToken: string } | undefined;
  let publisher: WebApiSlackHomePublisher;

  beforeAll(async () => {
    await slack.start();
    publisher = new WebApiSlackHomePublisher(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 2_000 }), { tokens: () => tokens });
  });
  afterAll(async () => {
    await slack.stop();
  });
  beforeEach(() => {
    slack.reset();
    tokens = { botToken: BOT, appToken: 'xapp-test' };
  });

  it('publishes the Home view of one user with the bot token', async () => {
    expect(await publisher.publish({ tenantId: TENANT, slackUserId: 'U0ADA', view: VIEW })).toEqual({ kind: 'PUBLISHED' });

    expect(slack.homes).toEqual([{ userId: 'U0ADA', view: VIEW, hash: undefined }]);
    expect(slack.calls[0]).toMatchObject({ method: 'views.publish', token: BOT });
  });

  it('publishes over the view it was read against, and tells when another publication came first', async () => {
    await publisher.publish({ tenantId: TENANT, slackUserId: 'U0ADA', view: VIEW });
    const current = slack.homeHashOf('U0ADA');

    expect(await publisher.publish({ tenantId: TENANT, slackUserId: 'U0ADA', view: VIEW, hash: current })).toEqual({ kind: 'PUBLISHED' });
    expect(await publisher.publish({ tenantId: TENANT, slackUserId: 'U0ADA', view: VIEW, hash: current })).toEqual({ kind: 'HASH_CONFLICT' });
    expect(slack.homes).toHaveLength(2);
  });

  it('answers the wait a 429 asks for, without retrying by itself', async () => {
    slack.rateLimit('views.publish', 9);

    expect(await publisher.publish({ tenantId: TENANT, slackUserId: 'U0ADA', view: VIEW })).toEqual({ kind: 'RATE_LIMITED', retryAfterSeconds: 9 });
    expect(slack.calls).toHaveLength(1);
  });

  it.each([
    ['a token Slack refuses', () => slack.rotate({ botToken: 'xoxb-new' }), { kind: 'FAILED', failure: 'AUTH' }],
    ['a view Slack refuses', () => slack.fail('views.publish', 'invalid_arguments'), { kind: 'FAILED', failure: 'PLATFORM', code: 'invalid_arguments' }],
    ['a Slack code it does not know as one', () => slack.respond('views.publish', { ok: false, error: 'Internal Server Error!' }), { kind: 'FAILED', failure: 'PLATFORM', code: 'unknown_error' }],
  ])('fails on %s, with Slack\'s code only', async (_, arrange, expected) => {
    arrange();

    expect(await publisher.publish({ tenantId: TENANT, slackUserId: 'U0ADA', view: VIEW })).toEqual(expected);
  });

  // The refresh task retries an UNAVAILABLE publication (it may not have reached Slack), unlike AUTH, PLATFORM or NOT_CONNECTED.
  it('is unavailable when Slack does not answer in time', async () => {
    const impatient = new WebApiSlackHomePublisher(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 100 }), { tokens: () => tokens });
    slack.delay('views.publish', 400);

    expect(await impatient.publish({ tenantId: TENANT, slackUserId: 'U0ADA', view: VIEW })).toEqual({ kind: 'FAILED', failure: 'UNAVAILABLE' });
  });

  it('is unavailable when Slack cannot be reached', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const unreachable = new WebApiSlackHomePublisher(new SlackWebClients({ apiUrl: `http://127.0.0.1:${port}/api/`, timeoutMs: 1_000 }), { tokens: () => tokens });

    expect(await unreachable.publish({ tenantId: TENANT, slackUserId: 'U0ADA', view: VIEW })).toEqual({ kind: 'FAILED', failure: 'UNAVAILABLE' });
  });

  it('fails without calling Slack when Slack is not connected', async () => {
    tokens = undefined;

    expect(await publisher.publish({ tenantId: TENANT, slackUserId: 'U0ADA', view: VIEW })).toEqual({ kind: 'FAILED', failure: 'NOT_CONNECTED' });
    expect(slack.calls).toHaveLength(0);
  });
});
