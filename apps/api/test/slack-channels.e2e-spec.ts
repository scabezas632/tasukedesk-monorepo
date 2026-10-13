import { randomBytes } from 'node:crypto';
import { chosenSlackChannelSchema, slackChannelListSchema } from '@tasuke/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import { FakeSlackServer } from './support/fake-slack-server.js';

const BOT = 'xoxb-e2e-bot';
const APP = 'xapp-e2e-app';
const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };

/** docs/06, ADR-0054 §8 through the real app and a fake of Slack: the channel of each product, team and the triage queue, chosen from the bot's channels. */
describe('the Slack channels of the organization', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: APP });
  beforeAll(async () => {
    await slack.start();
  });
  afterAll(async () => {
    await slack.stop();
  });
  const world = configurationWorld({
    secretSealing: sealing,
    slack: {
      get apiUrl() {
        return slack.apiUrl;
      },
    },
  });
  const { w } = world;

  beforeEach(async () => {
    slack.reset();
    slack.addChannel({ id: 'C0SUPPORT', name: 'soporte-aaa' });
    slack.addChannel({ id: 'G0BILLING', name: 'facturacion', isPrivate: true });
    slack.addChannel({ id: 'C0SHARED', name: 'acme-compartido', isExtShared: true });
    slack.addChannel({ id: 'C0GENERAL', name: 'general', isMember: false });
    await w.connection.collection('slack_channel_bindings').deleteMany({});
    await w.http.put('/v1/installation/slack').set(world.owner).send({ botToken: BOT, appToken: APP }).expect(200);
  });

  it('lists the channels the bot is in to a product administrator, the shared one flagged external', async () => {
    const admin = await world.productAdminOf(w.productA);

    const list = slackChannelListSchema.parse((await w.http.get('/v1/slack/channels').set(admin).expect(200)).body);

    expect(list).toEqual({
      connected: true,
      channels: [
        { id: 'C0SHARED', name: 'acme-compartido', isPrivate: false, external: true },
        { id: 'G0BILLING', name: 'facturacion', isPrivate: true, external: false },
        { id: 'C0SUPPORT', name: 'soporte-aaa', isPrivate: false, external: false },
      ],
    });
    expect((await w.http.get('/v1/slack/channels').set(w.agent(w.ada))).status).toBe(403);
  });

  it('lets the product administrator choose the product\'s channel, which its agents read', async () => {
    const admin = await world.productAdminOf(w.productA);

    const chosen = await w.http.put(`/v1/products/${w.productA}/slack-channel`).set(admin).send({ channelId: 'C0SUPPORT' }).expect(200);

    expect(chosenSlackChannelSchema.parse(chosen.body)).toEqual({ channel: { id: 'C0SUPPORT', name: 'soporte-aaa', external: false } });
    expect((await w.http.get(`/v1/products/${w.productA}/slack-channel`).set(w.agent(w.ada)).expect(200)).body).toEqual(chosen.body);
    for (const outsider of await world.notAdminsOfA()) {
      expect((await w.http.put(`/v1/products/${w.productA}/slack-channel`).set(outsider).send({ channelId: 'C0SUPPORT' })).status).toBe(403);
    }
  });

  it('refuses a channel the bot was not invited to (422), and clears the channel with null', async () => {
    const admin = await world.productAdminOf(w.productA);

    const refused = await w.http.put(`/v1/products/${w.productA}/slack-channel`).set(admin).send({ channelId: 'C0GENERAL' });
    expect([refused.status, w.problem(refused).code]).toEqual([422, 'SLACK_CHANNEL_NOT_AVAILABLE']);

    await w.http.put(`/v1/products/${w.productA}/slack-channel`).set(admin).send({ channelId: 'C0SHARED' }).expect(200);
    expect((await w.http.put(`/v1/products/${w.productA}/slack-channel`).set(admin).send({ channelId: null }).expect(200)).body).toEqual({ channel: null });
    expect(await w.count('slack_channel_bindings')).toBe(0);
  });

  it('lets the product administrator choose the channel of one of its teams', async () => {
    const admin = await world.productAdminOf(w.productA);

    await w.http.put(`/v1/teams/${w.helpDeskA}/slack-channel`).set(admin).send({ channelId: 'G0BILLING' }).expect(200);

    expect((await w.http.get(`/v1/teams/${w.helpDeskA}/slack-channel`).set(w.agent(w.ada)).expect(200)).body).toEqual({ channel: { id: 'G0BILLING', name: 'facturacion', external: false } });
    const unknown = await w.http.get('/v1/teams/00000000-0000-7000-8000-0000000000ff/slack-channel').set(admin);
    expect([unknown.status, w.problem(unknown).code]).toEqual([404, 'TEAM_NOT_FOUND']);
  });

  it('keeps the triage channel for the organization administrator', async () => {
    await w.http.put('/v1/installation/slack/triage-channel').set(world.owner).send({ channelId: 'C0SUPPORT' }).expect(200);

    expect((await w.http.get('/v1/installation/slack/triage-channel').set(world.owner).expect(200)).body).toEqual({ channel: { id: 'C0SUPPORT', name: 'soporte-aaa', external: false } });
    expect((await w.http.put('/v1/installation/slack/triage-channel').set(await world.productAdminOf(w.productA)).send({ channelId: 'C0SUPPORT' })).status).toBe(403);
  });

  it('has no channels to offer while Slack is disconnected, and cannot choose one (409)', async () => {
    await w.http.delete('/v1/installation/slack').set(world.owner).expect(204);
    const admin = await world.productAdminOf(w.productA);

    expect((await w.http.get('/v1/slack/channels').set(admin).expect(200)).body).toEqual({ connected: false, channels: [] });
    const refused = await w.http.put(`/v1/products/${w.productA}/slack-channel`).set(admin).send({ channelId: 'C0SUPPORT' });
    expect([refused.status, w.problem(refused).code]).toEqual([409, 'SLACK_NOT_CONNECTED']);
  });

  it('shows the channel of a product or of one of its teams to its members only', async () => {
    const admin = await world.productAdminOf(w.productA);
    await w.http.put(`/v1/products/${w.productA}/slack-channel`).set(admin).send({ channelId: 'C0SUPPORT' }).expect(200);
    await w.http.put(`/v1/teams/${w.helpDeskA}/slack-channel`).set(admin).send({ channelId: 'G0BILLING' }).expect(200);

    for (const outsider of await world.notMembersOfA()) {
      expect((await w.http.get(`/v1/products/${w.productA}/slack-channel`).set(outsider)).status).toBe(403);
      expect((await w.http.get(`/v1/teams/${w.helpDeskA}/slack-channel`).set(outsider)).status).toBe(403);
    }
  });

  it('lets only the administrator of the team\'s product choose its channel, never an administrator of another product', async () => {
    for (const outsider of await world.notAdminsOfA()) {
      expect((await w.http.put(`/v1/teams/${w.helpDeskA}/slack-channel`).set(outsider).send({ channelId: 'G0BILLING' })).status).toBe(403);
    }
    expect(await w.count('slack_channel_bindings')).toBe(0);
  });

  it('answers 503 SLACK_UNAVAILABLE when Slack fails, never a refusal of the channel, and stores nothing', async () => {
    const admin = await world.productAdminOf(w.productA);

    slack.fail('conversations.list', 'internal_error');
    const list = await w.http.get('/v1/slack/channels').set(admin);
    expect([list.status, w.problem(list).code]).toEqual([503, 'SLACK_UNAVAILABLE']);

    slack.fail('conversations.info', 'internal_error');
    const chosen = await w.http.put(`/v1/products/${w.productA}/slack-channel`).set(admin).send({ channelId: 'C0SUPPORT' });
    expect([chosen.status, w.problem(chosen).code]).toEqual([503, 'SLACK_UNAVAILABLE']);
    expect(await w.count('slack_channel_bindings')).toBe(0);
  });
});
