import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { InboxedEnvelopeSink } from '../src/slack/infrastructure/inbound/inboxed-envelope.sink.js';
import { SlackHomeAction } from '../src/slack/infrastructure/inbound/slack-actions.js';
import { deliverEnvelope } from '../src/slack/infrastructure/socket/socket-mode.opener.js';
import { SLACK_ENVELOPE_SINK } from '../src/slack/slack.tokens.js';
import { FakeAppLogger } from './fakes/fake-app-logger.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeSlackServer } from './support/fake-slack-server.js';
import { SECRET_BODY, SECRET_EMAIL } from './support/ticketing-world.js';

const BOT = 'xoxb-e2e-bot';
const APP = 'xapp-e2e-app';
const PANEL = 'https://desk.example.com';
const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };

/**
 * ADR-0074 slice 1 through the real app: `app_home_opened` and the Refresh button enter where the Socket Mode connection hands envelopes over, the sections are
 * read with the panel's use cases as the mapped agent, and the view goes out with `views.publish` to a fake of Slack's Web API. No real Slack is called.
 */
describe('the Slack Home tab (ADR-0074)', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: APP });
  beforeAll(async () => {
    await slack.start();
  });
  afterAll(async () => {
    await slack.stop();
  });
  const world = configurationWorld({
    secretSealing: sealing,
    scheduler: { enabled: false },
    slack: {
      panelUrl: PANEL,
      get apiUrl() {
        return slack.apiUrl;
      },
    },
  });
  const { w } = world;
  let sink: InboxedEnvelopeSink;
  let ticketId: string;
  let escalationId: string;
  // Fresh Slack users each test: the directory caches a mapping for 10 minutes of a clock that restarts.
  let round = 0;
  let ADA = '';
  let GRACE = '';
  let NOBODY = '';

  beforeAll(() => {
    sink = w.app.get<InboxedEnvelopeSink>(SLACK_ENVELOPE_SINK);
  });

  const envelope = async (type: 'events_api' | 'interactive', body: Record<string, unknown>): Promise<void> => {
    await deliverEnvelope({ ack: () => Promise.resolve(), envelope_id: randomUUID(), type, body }, sink, new FakeAppLogger());
    await sink.idle();
  };
  const opened = (user: string, view?: { hash: string }) => ({
    type: 'event_callback',
    team_id: 'T0FAKE',
    event_id: `Ev${randomUUID()}`,
    event: { type: 'app_home_opened', user, channel: 'D0HOME', tab: 'home', event_ts: '1760000200.000001', ...(view === undefined ? {} : { view: { id: `VHOME${user}`, type: 'home', hash: view.hash } }) },
  });
  const refresh = (user: string, hash: string | undefined) => ({
    type: 'block_actions',
    user: { id: user },
    trigger_id: `trigger-${randomUUID()}`,
    container: { type: 'view', view_id: `VHOME${user}` },
    view: { id: `VHOME${user}`, type: 'home', ...(hash === undefined ? {} : { hash }) },
    actions: [{ action_id: SlackHomeAction.REFRESH, value: '{}' }],
  });
  const homesOf = (user: string) => slack.homes.filter((home) => home.userId === user);
  const textOf = (value: unknown): string => JSON.stringify(value);

  beforeEach(async () => {
    slack.reset();
    round += 1;
    [ADA, GRACE, NOBODY] = [`U0ADA${round}`, `U0GRACE${round}`, `U0NOBODY${round}`];
    slack.addUser({ id: ADA, email: 'ada@acme.example.com' });
    slack.addUser({ id: GRACE, email: 'grace@acme.example.com' });
    slack.addUser({ id: NOBODY, email: 'nobody@elsewhere.example' });
    await Promise.all(['slack_inbox', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: 'ada@acme.example.com' } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.grace) }, { $set: { email: 'grace@acme.example.com' } });
    await w.http.put('/v1/installation/slack').set(world.owner).send({ botToken: BOT, appToken: APP }).expect(200);
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer({ email: SECRET_EMAIL })).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
    escalationId = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Cobro duplicado secreto', summary: 'Resumen secreto' }).expect(201)).body as { escalationId: string }).escalationId;
  });

  it('publishes the agent\'s own sections when the Home is opened, with no contact e-mail and no escalation text anywhere', async () => {
    await envelope('events_api', opened(ADA));

    const [home] = homesOf(ADA);
    expect(homesOf(ADA)).toHaveLength(1);
    expect(home?.view['type']).toBe('home');
    const text = textOf(home?.view);
    expect(text).toContain('Mis tickets');
    expect(text).toContain('Mis derivaciones');
    expect(text).toContain(`${PANEL}/inbox/${ticketId}`);
    expect(text).not.toContain('Derivaciones de mi equipo'); // the help desk agent is in no specialist team
    expect(text).not.toContain(SECRET_EMAIL);
    expect(text).not.toContain('secreto');
    expect(text).not.toContain('Canary body');
  });

  it('publishes the queue of the specialist\'s team, and their own Home only', async () => {
    await w.as(w.http.post(`/v1/escalations/${escalationId}/take`), w.agent(w.grace)).expect(200);

    await envelope('events_api', opened(GRACE));

    expect(slack.homes.map((home) => home.userId)).toEqual([GRACE]);
    const text = textOf(homesOf(GRACE)[0]?.view);
    expect(text).toContain('Derivaciones de mi equipo');
    expect(text).toContain(`${PANEL}/escalations/${escalationId}`);
    expect(text).toContain('*Tuya*');
    expect(text).not.toContain('Mis tickets');
    expect(text).not.toContain(SECRET_EMAIL);
  });

  it('publishes only the fixed view to a Slack user who maps to no agent', async () => {
    await envelope('events_api', opened(NOBODY));

    const text = textOf(homesOf(NOBODY)[0]?.view);
    expect(text).toContain('Tu usuario de Slack no corresponde a un agente activo de Tasuke Desk');
    expect(text).toContain(`${PANEL}/login`);
    expect(text).not.toContain('IBU');
    expect(text).not.toContain('button');
  });

  it('publishes again over the current view when Refresh is pressed', async () => {
    await envelope('events_api', opened(ADA));
    const hash = slack.homeHashOf(ADA);

    await envelope('interactive', refresh(ADA, hash));

    expect(homesOf(ADA)).toHaveLength(2);
    expect(homesOf(ADA)[1]?.hash).toBe(hash);
    expect(textOf(homesOf(ADA)[1]?.view)).toContain('Mis tickets');
  });

  it('leaves the newer view when a stale one would replace it', async () => {
    await envelope('events_api', opened(ADA));

    await envelope('events_api', opened(ADA, { hash: 'stale' }));

    expect(homesOf(ADA)).toHaveLength(1);
  });
});
