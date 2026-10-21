import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { SLACK_HOME_REFRESH_TASK } from '../src/slack/application/slack-home-refresh.js';
import type { InboxedEnvelopeSink } from '../src/slack/infrastructure/inbound/inboxed-envelope.sink.js';
import { deliverEnvelope } from '../src/slack/infrastructure/socket/socket-mode.opener.js';
import { SLACK_ENVELOPE_SINK } from '../src/slack/slack.tokens.js';
import { FakeAppLogger } from './fakes/fake-app-logger.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeSlackServer } from './support/fake-slack-server.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { SECRET_BODY, SECRET_EMAIL } from './support/ticketing-world.js';

const BOT = 'xoxb-e2e-bot';
const APP = 'xapp-e2e-app';
const PANEL = 'https://desk.example.com';
const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };

/**
 * ADR-0074 slice 4 through the real app, the outbox, the scheduler and a fake of Slack's Web API: a fact that changes an agent's Home republishes it, 15
 * seconds later and once per burst, only for who opened it in the last 14 days, at the installation's pace, waiting out a 429. No real Slack is called.
 */
describe('the targeted refresh of the Slack Home tab (ADR-0074 §5)', () => {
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
  let runner: ScheduledTaskRunner;
  // Fresh Slack users each test: the directory caches a mapping for 10 minutes.
  let round = 0;
  let ADA = '';
  let GRACE = '';

  beforeAll(() => {
    sink = w.app.get<InboxedEnvelopeSink>(SLACK_ENVELOPE_SINK);
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });

  const opened = async (user: string): Promise<void> => {
    const body = { type: 'event_callback', team_id: 'T0FAKE', event_id: `Ev${randomUUID()}`, event: { type: 'app_home_opened', user, channel: 'D0HOME', tab: 'home', event_ts: '1760000200.000001' } };
    await deliverEnvelope({ ack: () => Promise.resolve(), envelope_id: randomUUID(), type: 'events_api', body }, sink, new FakeAppLogger());
    await sink.idle();
  };
  const homesOf = (user: string) => slack.homes.filter((home) => home.userId === user);
  const textOf = (value: unknown): string => JSON.stringify(value);
  const newTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer({ email: SECRET_EMAIL })).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const assignToAda = async (ticketId: string): Promise<void> => {
    await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
  };
  /** Lets the outbox reach the consumers, then runs what is due, `seconds` later, a second at a time. */
  const later = async (seconds: number): Promise<void> => {
    await w.dispatcher.drain();
    for (let second = 0; second < seconds; second += 1) {
      await runner.runDue();
      w.clock.advance({ seconds: 1 });
    }
    await runner.runDue();
  };
  const refreshTasks = () => w.connection.collection('scheduled_tasks').countDocuments({ type: SLACK_HOME_REFRESH_TASK });

  beforeEach(async () => {
    slack.reset();
    round += 1;
    [ADA, GRACE] = [`U0ADA${round}`, `U0GRACE${round}`];
    slack.addUser({ id: ADA, email: 'ada@acme.example.com' });
    slack.addUser({ id: GRACE, email: 'grace@acme.example.com' });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: 'ada@acme.example.com' } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.grace) }, { $set: { email: 'grace@acme.example.com' } });
    await w.http.put('/v1/installation/slack').set(world.owner).send({ botToken: BOT, appToken: APP }).expect(200);
    await w.dispatcher.drain(); // the facts of earlier tests are behind us
    await Promise.all(['slack_inbox', 'scheduled_tasks', 'slack_home_views'].map((name) => w.connection.collection(name).deleteMany({})));
  });

  it('republishes the Home of an agent who opened it once a ticket is assigned to them, 15 seconds later, read then', async () => {
    await opened(ADA);
    const ticketId = await newTicket();
    await assignToAda(ticketId);

    await later(14);
    expect(homesOf(ADA)).toHaveLength(1); // the opening only

    await later(1);
    expect(homesOf(ADA)).toHaveLength(2);
    expect(homesOf(ADA)[1]?.hash).toBeUndefined();
    const text = textOf(homesOf(ADA)[1]?.view);
    expect(text).toContain(`${PANEL}/inbox/${ticketId}`);
    expect(text).not.toContain(SECRET_EMAIL);
  });

  it('gives one publication for ten facts in a row', async () => {
    await opened(ADA);
    for (let n = 0; n < 10; n += 1) await assignToAda(await newTicket());

    await later(20);

    expect(homesOf(ADA)).toHaveLength(2);
  });

  it('publishes nothing for an agent who never opened the Home, and schedules nothing for them', async () => {
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    const ticketId = await newTicket();
    await assignToAda(ticketId);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Motivo', summary: 'Resumen' }).expect(201);

    await later(20);

    expect(slack.homes).toEqual([]);
    expect(await refreshTasks()).toBe(0);
  });

  it('waits out a 429 at its Retry-After, then publishes', async () => {
    await opened(ADA);
    await assignToAda(await newTicket());
    slack.rateLimit('views.publish', 30);

    await later(15);
    expect(homesOf(ADA)).toHaveLength(1);
    await later(28);
    expect(homesOf(ADA)).toHaveLength(1);

    await later(2);
    expect(homesOf(ADA)).toHaveLength(2);
  });

  // ADR-0058 §6: a level notice is a scheduler task, recorded as an outbox fact once told, so the members of the team of the leg see it in their Home.
  it('republishes the Home of a member of the team of the leg when its level target is at risk', async () => {
    // The world starts on a closed Sunday: Monday 10:00 in Santiago (14:00Z), where the level clocks run; a product's default take target is 4 hours.
    w.clock.advance({ milliseconds: Date.parse('2036-06-02T14:00:00.000Z') - w.clock.now().getTime() });
    const ada = { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(w.ada, TEST_TENANT_ID)).accessToken}` };
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    const ticketId = await newTicket();
    await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), ada).send({ teamId: specialists, reason: 'Motivo', summary: 'Resumen' }).expect(201);
    await later(20); // the opening is behind: Grace had not opened the Home then
    await opened(GRACE);
    expect(homesOf(GRACE)).toHaveLength(1);

    w.clock.advance({ milliseconds: Date.parse('2036-06-02T17:00:00.000Z') - w.clock.now().getTime() }); // a quarter of the time to take left
    await runner.runDue();
    expect(await w.connection.collection('outbox').countDocuments({ type: 'escalations.level-sla-at-risk' })).toBe(1);
    await later(14);
    expect(homesOf(GRACE)).toHaveLength(1);

    await later(1);
    expect(homesOf(GRACE)).toHaveLength(2);
    expect(textOf(homesOf(GRACE)[1]?.view)).not.toContain(SECRET_EMAIL);
  });

  // Last: the deactivation takes Ada out of her teams for the rest of this file.
  it('publishes the fixed view at once to an agent who is deactivated, without waiting for the directory\'s cache, and forgets them', async () => {
    await opened(ADA); // the directory now remembers Ada for 10 minutes

    await w.as(w.http.post(`/v1/agents/${w.ada}/deactivation`), world.owner).expect(204);
    await later(1); // no 15 seconds: the next slot of the pace, a second after the opening took one

    const last = textOf(homesOf(ADA).at(-1)?.view);
    expect(homesOf(ADA)).toHaveLength(2);
    expect(last).toContain('Tu usuario de Slack no corresponde a un agente activo de Tasuke Desk');
    expect(last).not.toContain('IBU');
    expect(await w.connection.collection('slack_home_views').countDocuments({ slackUserId: ADA })).toBe(0);
  });
});
