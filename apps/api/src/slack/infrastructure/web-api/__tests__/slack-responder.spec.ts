import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeSlackServer } from '../../../../../test/support/fake-slack-server.js';
import { WebApiSlackResponder } from '../slack-responder.js';
import { SlackWebClients } from '../slack-web-clients.js';

const BOT = 'xoxb-test-bot';
const to = { channelId: 'C0SUPPORT', userId: 'U0ADA', threadTs: '1760000000.000001' };

/** SP-19: the answers to who acted, against a fake of the Web API. An answer is a courtesy: a failure is logged by code and never thrown. */
describe('WebApiSlackResponder', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: 'xapp-test' });
  let tokens: { botToken: string; appToken: string } | undefined;
  let logger: FakeAppLogger;
  let responder: WebApiSlackResponder;

  beforeAll(async () => {
    await slack.start();
  });
  afterAll(async () => {
    await slack.stop();
  });
  beforeEach(() => {
    slack.reset();
    slack.addChannel({ id: 'C0SUPPORT', name: 'soporte' });
    tokens = { botToken: BOT, appToken: 'xapp-test' };
    logger = new FakeAppLogger();
    responder = new WebApiSlackResponder(new SlackWebClients({ apiUrl: slack.apiUrl, timeoutMs: 2_000 }), { tokens: () => tokens }, logger);
  });

  it('answers in the thread only the person sees, and opens a modal for a trigger', async () => {
    await responder.ephemeral(to, { text: 'CANARY-TEXT' });
    expect(await responder.openView('trigger-1', { type: 'modal' })).toBe(true);

    expect(slack.ephemerals).toEqual([expect.objectContaining({ channel: 'C0SUPPORT', user: 'U0ADA', threadTs: to.threadTs, text: 'CANARY-TEXT' })]);
    expect(slack.views).toEqual([{ triggerId: 'trigger-1', view: { type: 'modal' } }]);
  });

  it('says nothing without a connected app, and logs it as not connected', async () => {
    tokens = undefined;

    await responder.ephemeral(to, { text: 'CANARY-TEXT' });
    expect(await responder.openView('trigger-1', { type: 'modal' })).toBe(false);

    expect(slack.calls).toEqual([]);
    expect(logger.warnings.map((warning) => warning.fields)).toEqual([
      { method: 'chat.postEphemeral', code: 'not_connected' },
      { method: 'views.open', code: 'not_connected' },
    ]);
  });

  it('swallows a refusal or a fault of Slack, logging the method and code only, never the text', async () => {
    slack.fail('views.open', 'expired_trigger_id');
    slack.fail('chat.postEphemeral', 'internal_error');

    expect(await responder.openView('trigger-1', { type: 'modal' })).toBe(false);
    await responder.ephemeral(to, { text: 'CANARY-TEXT' });

    expect(logger.warnings.map((warning) => warning.fields)).toEqual([
      { method: 'views.open', code: 'expired_trigger_id' },
      { method: 'chat.postEphemeral', code: 'internal_error' },
    ]);
    expect(JSON.stringify(logger.lines())).not.toContain('CANARY');
  });
});
