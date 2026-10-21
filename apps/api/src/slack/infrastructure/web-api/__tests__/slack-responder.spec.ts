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
    expect(await responder.openView('trigger-1', { type: 'modal' })).toEqual({ opened: true, viewId: 'V000001', hash: expect.any(String) });

    expect(slack.ephemerals).toEqual([expect.objectContaining({ channel: 'C0SUPPORT', user: 'U0ADA', threadTs: to.threadTs, text: 'CANARY-TEXT' })]);
    expect(slack.views).toEqual([{ triggerId: 'trigger-1', view: { type: 'modal' } }]);
  });

  it('says nothing without a connected app, and logs it as not connected', async () => {
    tokens = undefined;

    await responder.ephemeral(to, { text: 'CANARY-TEXT' });
    expect(await responder.openView('trigger-1', { type: 'modal' })).toEqual({ opened: false });
    expect(await responder.updateView({ viewId: 'V000001', view: { type: 'modal' } })).toBe('FAILED');

    expect(slack.calls).toEqual([]);
    expect(logger.warnings.map((warning) => warning.fields)).toEqual([
      { method: 'chat.postEphemeral', code: 'not_connected' },
      { method: 'views.open', code: 'not_connected' },
      { method: 'views.update', code: 'not_connected' },
    ]);
  });

  it('swallows a refusal or a fault of Slack, logging the method and code only, never the text', async () => {
    slack.fail('views.open', 'expired_trigger_id');
    slack.fail('chat.postEphemeral', 'internal_error');

    expect(await responder.openView('trigger-1', { type: 'modal' })).toEqual({ opened: false });
    await responder.ephemeral(to, { text: 'CANARY-TEXT' });

    expect(logger.warnings.map((warning) => warning.fields)).toEqual([
      { method: 'views.open', code: 'expired_trigger_id' },
      { method: 'chat.postEphemeral', code: 'internal_error' },
    ]);
    expect(JSON.stringify(logger.lines())).not.toContain('CANARY');
  });

  // Review finding R3-trigger-window: a modal opened at once with the trigger id is replaced later, by its id and with the hash it was opened with.
  it('replaces an opened modal by its id and hash', async () => {
    const opened = await responder.openView('trigger-1', { type: 'modal', title: 'loading' });
    if (!opened.opened) throw new Error('the modal did not open');

    expect(await responder.updateView({ viewId: opened.viewId, hash: opened.hash, view: { type: 'modal', title: 'CANARY-TEXT' } })).toBe('UPDATED');

    expect(slack.viewUpdates).toEqual([{ viewId: opened.viewId, hash: opened.hash, view: { type: 'modal', title: 'CANARY-TEXT' } }]);
  });

  it.each([
    ['a modal the person closed', 'not_found', 'VGONE', undefined],
    ['a modal changed meanwhile', 'hash_conflict', 'V000001', 'stale-hash'],
  ])('tells a replacement Slack refuses for %s as CLOSED, logged by method and code only, never the view', async (_, code, viewId, hash) => {
    await responder.openView('trigger-1', { type: 'modal' });

    expect(await responder.updateView({ viewId, ...(hash === undefined ? {} : { hash }), view: { type: 'modal', title: 'CANARY-TEXT' } })).toBe('CLOSED');

    expect(slack.viewUpdates).toEqual([]);
    expect(logger.warnings.map((warning) => warning.fields)).toEqual([{ method: 'views.update', code }]);
    expect(JSON.stringify(logger.lines())).not.toContain('CANARY');
  });

  // Review finding R3-silent-update-failure: only a modal that is gone is left in silence; any other refusal or fault is a failure to tell.
  it.each([
    ['a fault of Slack', (): void => slack.fail('views.update', 'internal_error'), 'internal_error'],
    ['an invalid view', (): void => slack.fail('views.update', 'invalid_arguments'), 'invalid_arguments'],
  ])('tells a replacement that fails for %s as FAILED, logged by method and code only', async (_, failing, code) => {
    const opened = await responder.openView('trigger-1', { type: 'modal' });
    if (!opened.opened) throw new Error('the modal did not open');
    failing();

    expect(await responder.updateView({ viewId: opened.viewId, hash: opened.hash, view: { type: 'modal', title: 'CANARY-TEXT' } })).toBe('FAILED');

    expect(logger.warnings.map((warning) => warning.fields)).toEqual([{ method: 'views.update', code }]);
    expect(JSON.stringify(logger.lines())).not.toContain('CANARY');
  });
});
