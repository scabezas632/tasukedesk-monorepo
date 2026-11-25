import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import type { InboxedEnvelopeSink } from '../src/slack/infrastructure/inbound/inboxed-envelope.sink.js';
import { SlackHomeAction, SlackHomeModal } from '../src/slack/infrastructure/inbound/slack-actions.js';
import { deliverEnvelope } from '../src/slack/infrastructure/socket/socket-mode.opener.js';
import { SLACK_ENVELOPE_SINK } from '../src/slack/slack.tokens.js';
import { FakeAppLogger } from './fakes/fake-app-logger.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeSlackServer } from './support/fake-slack-server.js';
import { expectOk } from './support/result.js';
import { admin, SECRET_BODY, SECRET_EMAIL } from './support/ticketing-world.js';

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
  let runner: ScheduledTaskRunner;
  let ticketId: string;
  let escalationId: string;
  let productId: string;
  // Fresh Slack users each test: the directory caches a mapping for 10 minutes of a clock that restarts.
  let round = 0;
  let ADA = '';
  let GRACE = '';
  let NOBODY = '';

  beforeAll(() => {
    sink = w.app.get<InboxedEnvelopeSink>(SLACK_ENVELOPE_SINK);
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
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
  const homeAction = (user: string, action: string, value: Record<string, unknown>) => ({
    type: 'block_actions',
    user: { id: user },
    trigger_id: `trigger-${randomUUID()}`,
    container: { type: 'view', view_id: `VHOME${user}` },
    view: { id: `VHOME${user}`, type: 'home' },
    actions: [{ action_id: action, value: JSON.stringify(value) }],
  });
  const escalationAs = async (agentId: string) =>
    (await w.as(w.http.get(`/v1/escalations/${escalationId}`), w.agent(agentId)).expect(200)).body as { state: string; takerId: string | null; ticketIds: string[] };
  const homesOf = (user: string) => slack.homes.filter((home) => home.userId === user);
  const textOf = (value: unknown): string => JSON.stringify(value);

  beforeEach(async () => {
    slack.reset();
    round += 1;
    [ADA, GRACE, NOBODY] = [`U0ADA${round}`, `U0GRACE${round}`, `U0NOBODY${round}`];
    slack.addUser({ id: ADA, email: 'ada@acme.example.com' });
    slack.addUser({ id: GRACE, email: 'grace@acme.example.com' });
    slack.addUser({ id: NOBODY, email: 'nobody@elsewhere.example' });
    await Promise.all(['slack_inbox', 'scheduled_tasks', 'slack_home_views'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: 'ada@acme.example.com' } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.grace) }, { $set: { email: 'grace@acme.example.com' } });
    await w.http.put('/v1/installation/slack').set(world.owner).send({ botToken: BOT, appToken: APP }).expect(200);
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer({ email: SECRET_EMAIL })).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
    productId = ((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as { productId: string }).productId;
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
    expect(text).toContain(`${PANEL}/inbox/${ticketId}?product=${productId}|`); // ADR-0074 §2: the panel opens it in its product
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
    expect(text).toContain(`${PANEL}/escalations/${escalationId}?product=${productId}|`);
    expect(text).toContain('*Tuya*');
    expect(text).not.toContain('Mis tickets');
    expect(text).not.toContain(SECRET_EMAIL);
  });

  // ADR-0121 §7: a viewer («Lector») is never assigned nor in a team: its Home shows the open tickets of its product, without a personal queue or a button.
  it('publishes the open tickets of the product to a viewer, with no personal section, no button and no contact e-mail', async () => {
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: `Vera Viewer ${round}` }));
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId, productId, role: 'VIEWER' }));
    const VERA = `U0VERA${round}`;
    slack.addUser({ id: VERA, email: `vera${round}@acme.example.com` });
    await w.connection.collection('agents').updateOne({ _id: toBinary(agentId) }, { $set: { email: `vera${round}@acme.example.com` } });
    const { number } = (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as { number: string };

    await envelope('events_api', opened(VERA));

    const text = textOf(homesOf(VERA)[0]?.view);
    expect(text).toMatch(/Tickets de /u);
    expect(text).toContain(number);
    expect(text).toContain(`${PANEL}/inbox/${ticketId}?product=${productId}|`);
    expect(text).not.toContain('Mis tickets');
    expect(text).not.toContain('Derivaciones de mi equipo');
    expect(text).not.toContain(SECRET_EMAIL);
    expect(text).not.toContain('secreto');
    expect((homesOf(VERA)[0]?.view['blocks'] as { accessory?: unknown }[]).filter((block) => block.accessory !== undefined)).toEqual([]);
  });

  it('records who opened the Home, with ids and the instant only, and forgets a Slack user who maps to no agent', async () => {
    await envelope('events_api', opened(ADA));
    await envelope('events_api', opened(NOBODY));

    const views = await w.connection.collection('slack_home_views').find({}).toArray();
    expect(views.map((view) => view['slackUserId'] as string)).toEqual([ADA]);
    expect(Object.keys(views[0] ?? {}).sort()).toEqual(['_id', 'agentId', 'lastOpenedAt', 'slackUserId', 'tenantId']);
    expect(views[0]?.['lastOpenedAt']).toEqual(w.clock.now());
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

  // ADR-0074 §5: an opening that met a 429 is published again at Retry-After by the refresh task, read then.
  it('publishes the Home again at Retry-After when the opening met a 429', async () => {
    slack.rateLimit('views.publish', 30);

    await envelope('events_api', opened(ADA));
    expect(homesOf(ADA)).toHaveLength(0);
    await runner.runDue();
    expect(homesOf(ADA)).toHaveLength(0);

    w.clock.advance({ seconds: 30 });
    await runner.runDue();

    expect(homesOf(ADA)).toHaveLength(1);
    expect(textOf(homesOf(ADA)[0]?.view)).toContain('Mis tickets');
  });

  it('leaves the newer view when a stale one would replace it', async () => {
    await envelope('events_api', opened(ADA));

    await envelope('events_api', opened(ADA, { hash: 'stale' }));

    expect(homesOf(ADA)).toHaveLength(1);
  });

  // ADR-0074 slice 2: section 1 (SLA at risk or breached, never repeated in section 2) and section 3 (pending communication, with the unassigned count).
  it('shows a breached ticket in section 1 and not again in «My tickets», with no contact e-mail', async () => {
    w.clock.advance({ milliseconds: 30 * 86_400_000 }); // a month later: the first response is long breached

    await envelope('events_api', opened(ADA));

    const text = textOf(homesOf(ADA)[0]?.view);
    expect(text).toContain('SLA en riesgo o vencido');
    expect(text).toContain(':red_circle: Vencido');
    expect(text.split(`${PANEL}/inbox/${ticketId}?product=${productId}|`)).toHaveLength(2); // one row, in section 1 only
    expect(text).not.toContain('Mis tickets'); // its only ticket is in section 1
    expect(text).not.toContain(SECRET_EMAIL);
  });

  it('shows a help desk agent their tickets pending communication and how many of the help desk wait for an assignee', async () => {
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    const resolve = async (id: string): Promise<void> => {
      await w.as(w.http.post(`/v1/escalations/${id}/take`), w.agent(w.grace)).expect(200);
      await w.as(w.http.post(`/v1/escalations/${id}/resolve`), w.agent(w.grace)).send({ resolution: 'Resuelto secreto' }).expect(200);
    };
    const nobodys = ((await w.as(w.http.post('/v1/tickets'), await w.customer({ email: SECRET_EMAIL })).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const other = ((await w.as(w.http.post(`/v1/tickets/${nobodys}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Otro secreto', summary: 'Resumen secreto' }).expect(201)).body as { escalationId: string }).escalationId;
    await resolve(escalationId);
    await resolve(other);
    await w.dispatcher.drain(); // the resolutions move both tickets to the PENDING_COMMUNICATION role status

    await envelope('events_api', opened(ADA));

    const text = textOf(homesOf(ADA)[0]?.view);
    expect(text).toContain('Pendientes de comunicar');
    expect(text.indexOf('Pendientes de comunicar')).toBeGreaterThan(text.indexOf('Mis tickets'));
    expect(text).toContain('1 ticket de tu mesa de ayuda está pendiente de comunicar sin asignado');
    expect(text).toContain(`${PANEL}/unassigned`);
    expect(text).not.toContain(`${PANEL}/inbox/${nobodys}`); // the unassigned one is only counted
    expect(text).not.toContain(SECRET_EMAIL);
    expect(text).not.toContain('secreto');
  });

  // ADR-0074 slice 3: «Take escalation» from the Home, through TakeEscalation with the mapped agent; the Home is published again with the outcome.
  it('lets a specialist take a pending escalation of their team from the Home, and publishes it again with the outcome', async () => {
    await envelope('events_api', opened(GRACE));
    expect(textOf(homesOf(GRACE)[0]?.view)).toContain(JSON.stringify(JSON.stringify({ escalationId })).slice(1, -1));

    await envelope('interactive', homeAction(GRACE, SlackHomeAction.TAKE_ESCALATION, { escalationId }));

    expect(await escalationAs(w.grace)).toMatchObject({ state: 'IN_PROGRESS', takerId: w.grace });
    const text = textOf(homesOf(GRACE)[1]?.view);
    expect(text).toContain('Tomaste la derivación.');
    expect(text).toContain('*Tuya*');
    expect(text).not.toContain(SlackHomeAction.TAKE_ESCALATION);
    expect(text).not.toContain(SECRET_EMAIL);
    expect(text).not.toContain('secreto');
  });

  it('executes nothing when a Slack user who maps to no agent presses «Take escalation»', async () => {
    await envelope('interactive', homeAction(NOBODY, SlackHomeAction.TAKE_ESCALATION, { escalationId }));

    expect(await escalationAs(w.grace)).toMatchObject({ state: 'PENDING', takerId: null });
    expect(textOf(homesOf(NOBODY)[0]?.view)).toContain('Tu usuario de Slack no corresponde a un agente activo de Tasuke Desk');
  });

  it('tells an agent outside the escalation\'s team why it was not taken, at the top of their Home', async () => {
    await envelope('interactive', homeAction(ADA, SlackHomeAction.TAKE_ESCALATION, { escalationId }));

    expect(await escalationAs(w.grace)).toMatchObject({ state: 'PENDING', takerId: null });
    expect(textOf(homesOf(ADA)[0]?.view)).toContain('No eres miembro del equipo que tiene esta derivación');
  });

  // ADR-0074 slice 3, ADR-0066: «Link to an escalation» and «Unlink» from the Home, through modals, with the mapped agent.
  describe('linking and unlinking tickets from the Home', () => {
    let second: string;
    const submission = (user: string, view: Record<string, unknown>, values: Record<string, string>) => ({
      type: 'view_submission',
      user: { id: user },
      trigger_id: `trigger-${randomUUID()}`,
      view: {
        id: 'VMODAL',
        callback_id: view['callback_id'],
        private_metadata: view['private_metadata'],
        state: { values: Object.fromEntries(Object.entries(values).map(([block, value]) => [block, { [block]: { type: 'static_select', selected_option: { value } } }])) },
      },
    });
    /** The modal as it was left: the loading one Slack opened with the trigger id, replaced by its id and hash (review finding R3-trigger-window). */
    const lastModal = () => slack.viewUpdates.at(-1)?.view as Record<string, unknown>;
    const loadingThenReplaced = (callbackId: string) => {
      const loading = slack.views.at(-1)?.view as Record<string, unknown>;
      expect(loading['callback_id']).toBe(callbackId);
      expect(loading['submit']).toBeUndefined();
      expect(textOf(loading)).toContain('Cargando…');
      const replaced = slack.viewUpdates.at(-1);
      expect(slack.calls.map((call) => call.method).filter((method) => method.startsWith('views.') && method !== 'views.publish').slice(-2)).toEqual(['views.open', 'views.update']);
      expect(replaced?.viewId).toBe(slack.openedViewIds.at(-1));
      expect(replaced?.hash).toEqual(expect.any(String));
    };

    beforeEach(async () => {
      second = ((await w.as(w.http.post('/v1/tickets'), await w.customer({ email: SECRET_EMAIL })).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
      await w.as(w.http.put(`/v1/tickets/${second}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
    });

    it('links a ticket of «My tickets» to an open escalation through the modal, then unlinks it, publishing the Home again each time', async () => {
      await envelope('events_api', opened(ADA));
      expect(textOf(homesOf(ADA)[0]?.view)).toContain(SlackHomeAction.LINK_TICKET);

      await envelope('interactive', homeAction(ADA, SlackHomeAction.LINK_TICKET, { ticketId: second }));
      loadingThenReplaced(SlackHomeModal.LINK_TICKET);
      const link = lastModal();
      expect(link['callback_id']).toBe(SlackHomeModal.LINK_TICKET);
      expect(textOf(link)).toContain(escalationId);
      expect(textOf(link)).toContain('aviso de derivación');

      await envelope('interactive', submission(ADA, link, { escalation: escalationId }));

      expect((await escalationAs(w.ada)).ticketIds).toContain(second);
      expect(textOf(homesOf(ADA).at(-1)?.view)).toContain('Ticket vinculado a la derivación.');
      expect(textOf(homesOf(ADA).at(-1)?.view)).toContain(SlackHomeAction.UNLINK_TICKET);

      await envelope('interactive', homeAction(ADA, SlackHomeAction.UNLINK_TICKET, { escalationId }));
      loadingThenReplaced(SlackHomeModal.UNLINK_TICKET);
      const unlink = lastModal();
      expect(unlink['callback_id']).toBe(SlackHomeModal.UNLINK_TICKET);
      expect(textOf(unlink)).toContain(second);
      expect(textOf(unlink)).not.toContain(ticketId); // the origin ticket is never unlinked

      await envelope('interactive', submission(ADA, unlink, { ticket: second }));

      expect((await escalationAs(w.ada)).ticketIds).not.toContain(second);
      expect(textOf(homesOf(ADA).at(-1)?.view)).toContain('Ticket desvinculado de la derivación.');
      const said = textOf([slack.views, slack.viewUpdates, slack.homes]);
      expect(said).not.toContain(SECRET_EMAIL);
      expect(said).not.toContain('secreto');
      expect(said).not.toContain('Canary body');
    });

    it('executes nothing when a Slack user who maps to no agent submits the modal', async () => {
      await envelope('interactive', homeAction(ADA, SlackHomeAction.LINK_TICKET, { ticketId: second }));

      await envelope('interactive', submission(NOBODY, lastModal(), { escalation: escalationId }));

      expect((await escalationAs(w.ada)).ticketIds).not.toContain(second);
      expect(textOf(homesOf(NOBODY)[0]?.view)).toContain('Tu usuario de Slack no corresponde a un agente activo de Tasuke Desk');
    });
  });
});
