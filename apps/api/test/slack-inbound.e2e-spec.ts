import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import type { InboxedEnvelopeSink } from '../src/slack/infrastructure/inbound/inboxed-envelope.sink.js';
import { SlackAction, SlackView } from '../src/slack/infrastructure/inbound/slack-actions.js';
import { slackInboundCopyOf } from '../src/slack/infrastructure/inbound/slack-inbound-copy.js';
import { deliverEnvelope } from '../src/slack/infrastructure/socket/socket-mode.opener.js';
import { SLACK_ENVELOPE_SINK } from '../src/slack/slack.tokens.js';
import { FakeAppLogger } from './fakes/fake-app-logger.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeSlackServer } from './support/fake-slack-server.js';
import { SECRET_BODY, SECRET_EMAIL } from './support/ticketing-world.js';

const BOT = 'xoxb-e2e-bot';
const APP = 'xapp-e2e-app';
const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };
const copy = slackInboundCopyOf('es');

interface View {
  readonly callback_id: string;
  readonly private_metadata: string;
  readonly blocks: Array<{ readonly block_id?: string; readonly element?: { readonly options?: Array<{ readonly value: string; readonly text: { readonly text: string } }> } }>;
}

/**
 * SP-19 through the real app: envelopes enter where the Socket Mode connection hands them over (`deliverEnvelope` and the sink), against a fake of Slack's Web
 * API; the use cases, the stores and the outbox are the real ones. No real Slack is called.
 */
describe('working a ticket from Slack (SP-19)', () => {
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
      panelUrl: 'https://desk.example.com',
      get apiUrl() {
        return slack.apiUrl;
      },
    },
  });
  const { w } = world;
  let runner: ScheduledTaskRunner;
  let sink: InboxedEnvelopeSink;
  let specialists: string;
  let ticketId: string;
  let parentTs: string;
  const acks: unknown[] = [];
  // Fresh Slack users each test: the world creates new agents every test, while the directory caches a mapping for 10 minutes of a clock that restarts.
  let round = 0;
  let ADA = '';
  let GRACE = '';
  let NOBODY = '';
  let SAM = '';
  /** Each message its own ts: deterministic, and never two alike in a test. */
  let messageTs = 0;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
    sink = w.app.get<InboxedEnvelopeSink>(SLACK_ENVELOPE_SINK);
  });

  /** Lets the outbox reach the Slack consumer, then runs the post tasks, each channel at its pace. */
  const deliverOutbox = async (): Promise<void> => {
    await w.dispatcher.drain();
    for (let round = 0; round < 10; round += 1) {
      await runner.runDue();
      w.clock.advance({ seconds: 1 });
    }
  };
  /** One envelope through the seam the Socket Mode connection uses, then the work it started. */
  const envelope = async (type: 'events_api' | 'interactive', body: Record<string, unknown>, envelopeId: string = randomUUID()): Promise<void> => {
    await deliverEnvelope({ ack: (response) => Promise.resolve(void acks.push(response)), envelope_id: envelopeId, type, body }, sink, new FakeAppLogger());
    await sink.idle();
  };
  const message = (user: string, text: string, options: { channel?: string; threadTs?: string; eventId?: string } = {}) => ({
    type: 'event_callback',
    event_id: options.eventId ?? `Ev${randomUUID()}`,
    event: { type: 'message', user, channel: options.channel ?? 'C0SUPPORT', ts: `1760000100.${String((messageTs += 1)).padStart(6, '0')}`, thread_ts: options.threadTs ?? parentTs, text },
  });
  const press = (user: string, action: SlackAction, value: Record<string, unknown>, options: { channel?: string; threadTs?: string } = {}) => ({
    type: 'block_actions',
    user: { id: user },
    trigger_id: `trigger-${randomUUID()}`,
    container: { type: 'message', channel_id: options.channel ?? 'C0SUPPORT', message_ts: options.threadTs ?? parentTs },
    actions: [{ action_id: action, value: JSON.stringify(value) }],
  });
  const submission = (user: string, view: { callback_id: string; private_metadata: string }, values: Record<string, { value?: string; selected?: string }>) => ({
    type: 'view_submission',
    user: { id: user },
    view: {
      callback_id: view.callback_id,
      private_metadata: view.private_metadata,
      state: {
        values: Object.fromEntries(
          Object.entries(values).map(([block, entry]) => [block, { [block]: entry.selected === undefined ? { type: 'plain_text_input', value: entry.value } : { type: 'static_select', selected_option: { value: entry.selected, text: { type: 'plain_text', text: 'x' } } } }]),
        ),
      },
    },
  });
  const lastView = (): View => slack.views.at(-1)?.view as unknown as View;
  const optionsOf = (view: View, block: string) => view.blocks.find((candidate) => candidate.block_id === block)?.element?.options ?? [];
  const said = (user: string): string[] => slack.ephemerals.filter((ephemeral) => ephemeral.user === user).map((ephemeral) => ephemeral.text);
  const notes = () => w.connection.collection('messages').find({ ticketId: toBinary(ticketId), visibility: 'INTERNAL' }).toArray();
  const escalationOf = async () => w.connection.collection('escalations').findOne({ ticketIds: toBinary(ticketId) });
  const chooseChannel = async (path: string, channelId: string) => w.http.put(path).set(await world.productAdminOf(w.productA)).send({ channelId }).expect(200);

  beforeEach(async () => {
    slack.reset();
    acks.length = 0;
    slack.addChannel({ id: 'C0SUPPORT', name: 'soporte-aaa' });
    slack.addChannel({ id: 'G0SPECIALISTS', name: 'facturacion', isPrivate: true });
    slack.addChannel({ id: 'C0SHARED', name: 'acme-compartido', isExtShared: true });
    round += 1;
    [ADA, GRACE, NOBODY, SAM] = [`U0ADA${round}`, `U0GRACE${round}`, `U0NOBODY${round}`, `U0SAM${round}`];
    slack.addUser({ id: ADA, email: 'Ada@Acme.example.com' });
    slack.addUser({ id: GRACE, email: 'grace@acme.example.com' });
    slack.addUser({ id: NOBODY, email: 'nobody@elsewhere.example' });
    slack.addUser({ id: SAM, email: 'sam@acme.example.com' });
    await Promise.all(['slack_channel_bindings', 'slack_threads', 'slack_inbox', 'slack_note_echoes', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: 'ada@acme.example.com' } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.grace) }, { $set: { email: 'grace@acme.example.com' } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.sam) }, { $set: { email: 'sam@acme.example.com' } });
    await w.http.put('/v1/installation/slack').set(world.owner).send({ botToken: BOT, appToken: APP }).expect(200);
    specialists = (await w.teamIdsOf(w.grace))[0] as string;
    await chooseChannel(`/v1/products/${w.productA}/slack-channel`, 'C0SUPPORT');
    await chooseChannel(`/v1/teams/${specialists}/slack-channel`, 'G0SPECIALISTS');
    ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer({ email: SECRET_EMAIL })).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await deliverOutbox();
    parentTs = slack.posts[0]?.ts as string;
  });

  it('posts the ticket\'s parent with its buttons', () => {
    const blocks = slack.posts[0]?.blocks as Array<{ type: string; elements?: Array<{ action_id: string }> }>;
    expect(blocks.find((block) => block.type === 'actions')?.elements?.map((button) => button.action_id)).toEqual([SlackAction.TAKE_TICKET, SlackAction.ESCALATE, SlackAction.CHANGE_STATUS, SlackAction.REPLY]);
  });

  it('refuses a Slack user who maps to no agent with an ephemeral message, and records nothing (golden rule 3)', async () => {
    await envelope('events_api', message(NOBODY, 'Esto no debería guardarse'));
    await envelope('interactive', press(NOBODY, SlackAction.TAKE_TICKET, { ticketId }));

    expect(said(NOBODY)).toEqual([copy.unmapped, copy.unmapped]);
    expect(await notes()).toEqual([]);
    expect((await w.stored(ticketId))?.['assigneeId'] ?? null).toBeNull();
  });

  it('keeps what an agent writes in the thread as an internal note, once, and does not mirror it back into the thread', async () => {
    const inThread = (): typeof slack.posts => slack.posts.filter((post) => post.threadTs === parentTs);
    const before = inThread(); // the ticket's description (ADR-0138) is already there
    const written = message(ADA, 'Revisé el cobro <https://billing.example/1|aquí>', { eventId: 'Ev-once' });
    await envelope('events_api', written);
    await envelope('events_api', written); // Slack's retry: a new envelope, the same event
    await deliverOutbox();

    const stored = await notes();
    expect(stored.map((note) => (note['pii'] as { body: string }).body)).toEqual(['Revisé el cobro aquí (https://billing.example/1)']);
    expect(inThread()).toEqual(before);
    expect(acks).toHaveLength(2);
  });

  it('takes the ticket for the agent who pressed "Tomar"', async () => {
    await envelope('interactive', press(ADA, SlackAction.TAKE_TICKET, { ticketId }));

    expect(said(ADA)).toEqual([copy.took]);
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: toBinary(w.ada) });
  });

  it('escalates through the modal, to a specialist team of the product', async () => {
    await envelope('interactive', press(ADA, SlackAction.ESCALATE, { ticketId }));
    const view = lastView();
    expect(view.callback_id).toBe(SlackView.ESCALATE);
    expect(optionsOf(view, 'team').map((option) => option.value)).toEqual([specialists]);

    await envelope('interactive', submission(ADA, view, { team: { selected: specialists }, reason: { value: 'Cobro duplicado' }, summary: { value: 'Dos cargos el lunes' } }));

    expect(said(ADA)).toEqual([copy.escalated]);
    expect(await escalationOf()).toMatchObject({ state: 'PENDING' });
  });

  it('changes the status to one the workflow allows, through the modal', async () => {
    await envelope('interactive', press(ADA, SlackAction.CHANGE_STATUS, { ticketId }));
    const view = lastView();
    const [target] = optionsOf(view, 'status');
    expect(target).toBeDefined();

    await envelope('interactive', submission(ADA, view, { status: { selected: target?.value ?? '' } }));

    expect(said(ADA)).toEqual([copy.statusChanged]);
    expect(await w.stored(ticketId)).toMatchObject({ statusId: toBinary(target?.value as string) });
  });

  it('replies to the customer through ReplyToCustomer with a preview, and undoes it within the window (golden rules 1 and 4)', async () => {
    await envelope('interactive', press(ADA, SlackAction.REPLY, { ticketId }));
    const compose = lastView();
    expect(compose.callback_id).toBe(SlackView.REPLY_COMPOSE);

    await envelope('interactive', submission(ADA, compose, { reply_text: { value: 'Hola, ya lo revisamos.' } }));
    const preview = (acks.at(-1) as { response_action: string; view: View }).view;
    expect(acks.at(-1)).toMatchObject({ response_action: 'update' });
    expect(await w.count('messages', { ticketId: toBinary(ticketId), visibility: 'PUBLIC', author: { type: 'AGENT', id: toBinary(w.ada) } })).toBe(0); // nothing sent before the confirmation

    await envelope('interactive', submission(ADA, preview, {}));
    const reply = await w.connection.collection('messages').findOne({ ticketId: toBinary(ticketId), 'reply.status': 'SCHEDULED' });
    expect((reply?.['pii'] as { body: string } | undefined)?.body).toBe('Hola, ya lo revisamos.');
    const scheduled = slack.ephemerals.at(-1);
    expect(scheduled?.threadTs).toBe(parentTs);
    expect(scheduled?.text).toContain(':hourglass_flowing_sand:');
    const buttons = (scheduled?.blocks as Array<{ elements?: Array<{ action_id: string; value: string }> }>)[1]?.elements ?? [];
    expect(buttons.map((button) => button.action_id)).toEqual([SlackAction.UNDO_REPLY, SlackAction.SEND_REPLY_NOW]);

    await envelope('interactive', press(ADA, SlackAction.UNDO_REPLY, JSON.parse(buttons[0]?.value ?? '{}') as Record<string, unknown>));

    expect(await w.connection.collection('messages').findOne({ _id: reply?.['_id'] as never })).toMatchObject({ reply: { status: 'CANCELLED' } });
    expect(said(ADA).at(-1)).toBe(copy.replyUndone);
    expect(lastView().callback_id).toBe(SlackView.REPLY_COMPOSE);
    expect(JSON.stringify(lastView().blocks)).toContain('Hola, ya lo revisamos.');
  });

  it('sends a reply now for its author', async () => {
    await envelope('interactive', press(ADA, SlackAction.REPLY, { ticketId }));
    await envelope('interactive', submission(ADA, lastView(), { reply_text: { value: 'Respuesta urgente' } }));
    await envelope('interactive', submission(ADA, (acks.at(-1) as { view: View }).view, {}));
    const buttons = (slack.ephemerals.at(-1)?.blocks as Array<{ elements?: Array<{ value: string }> }>)[1]?.elements ?? [];

    await envelope('interactive', press(ADA, SlackAction.SEND_REPLY_NOW, JSON.parse(buttons[1]?.value ?? '{}') as Record<string, unknown>));

    expect(said(ADA).at(-1)).toBe(copy.replySentNow);
    expect(await w.count('scheduled_tasks', { type: 'ticketing.deliver-reply', status: 'PENDING', runAt: { $lte: w.clock.now() } })).toBe(1);
  });

  it('lets only the author send a reply now or undo it: another agent who sees the ticket is refused, and the delivery stays as it was', async () => {
    await envelope('interactive', press(ADA, SlackAction.REPLY, { ticketId }));
    await envelope('interactive', submission(ADA, lastView(), { reply_text: { value: 'Respuesta de Ada' } }));
    await envelope('interactive', submission(ADA, (acks.at(-1) as { view: View }).view, {}));
    const buttons = (slack.ephemerals.at(-1)?.blocks as Array<{ elements?: Array<{ value: string }> }>)[1]?.elements ?? [];
    const delivery = async () => w.connection.collection('scheduled_tasks').findOne({ type: 'ticketing.deliver-reply', status: 'PENDING' });
    const runAt = (await delivery())?.['runAt'] as Date;

    await envelope('interactive', press(SAM, SlackAction.SEND_REPLY_NOW, JSON.parse(buttons[1]?.value ?? '{}') as Record<string, unknown>));
    await envelope('interactive', press(SAM, SlackAction.UNDO_REPLY, JSON.parse(buttons[0]?.value ?? '{}') as Record<string, unknown>));

    expect(said(SAM)).toEqual([copy.errors['REPLY_SEND_NOW_NOT_ALLOWED'], copy.errors['REPLY_CANCEL_NOT_ALLOWED']]);
    expect((await delivery())?.['runAt']).toEqual(runAt);
    expect(await w.count('messages', { ticketId: toBinary(ticketId), 'reply.status': 'SCHEDULED' })).toBe(1);
  });

  it('tells a specialist who presses "Responder al cliente" to leave a note for the help desk', async () => {
    await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'r', summary: 's' }).expect(201);
    await envelope('interactive', press(GRACE, SlackAction.REPLY, { ticketId }));

    expect(said(GRACE)).toEqual([copy.specialistReply]);
    expect(slack.views).toEqual([]);
  });

  describe('the escalation buttons in the team\'s thread (ADR-0055 §7)', () => {
    let teamTs: string;
    beforeEach(async () => {
      await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Cobro duplicado', summary: 'Dos cargos' }).expect(201);
      await deliverOutbox();
      teamTs = slack.posts.find((post) => post.channel === 'G0SPECIALISTS' && post.threadTs === undefined)?.ts as string;
    });
    const inTeam = { channel: 'G0SPECIALISTS', get threadTs() {
      return teamTs;
    } };
    const value = () => ({ ticketId, teamId: specialists });

    it('carries the escalation buttons of the team', () => {
      const blocks = slack.posts.find((post) => post.ts === teamTs)?.blocks as Array<{ type: string; elements?: Array<{ action_id: string }> }>;
      expect(blocks.find((block) => block.type === 'actions')?.elements?.map((button) => button.action_id)).toEqual([
        SlackAction.TAKE_ESCALATION,
        SlackAction.REQUEST_INFORMATION,
        SlackAction.RETURN_ESCALATION,
        SlackAction.REDIRECT_ESCALATION,
      ]);
    });

    it('takes the escalation, then asks the help desk for information', async () => {
      await envelope('interactive', press(GRACE, SlackAction.TAKE_ESCALATION, value(), inTeam));
      expect(await escalationOf()).toMatchObject({ state: 'IN_PROGRESS' });

      await envelope('interactive', press(GRACE, SlackAction.REQUEST_INFORMATION, value(), inTeam));
      await envelope('interactive', submission(GRACE, lastView(), { question: { value: '¿Qué tarjeta usó?' } }));

      expect(said(GRACE)).toEqual([copy.escalationTaken, copy.informationRequested]);
      expect(await escalationOf()).toMatchObject({ state: 'AWAITING_INFORMATION' });
    });

    it('returns the escalation to the help desk with its reason', async () => {
      await envelope('interactive', press(GRACE, SlackAction.RETURN_ESCALATION, value(), inTeam));
      await envelope('interactive', submission(GRACE, lastView(), { reason: { value: 'No es de facturación' } }));

      expect(said(GRACE)).toEqual([copy.escalationReturned]);
      expect(await escalationOf()).toMatchObject({ state: 'RETURNED' });
    });

    // ADR-0056 §3: what is written in the team's thread is a note of the escalation, mirrored into the ticket's thread of the product channel.
    it('keeps what the specialist writes in the team\'s thread as an escalation note, and mirrors it into the product thread only', async () => {
      await envelope('events_api', message(GRACE, 'Revisé los logs <https://logs.example/1|aquí>', inTeam));
      await deliverOutbox();

      expect((await escalationOf())?.['notes']).toEqual([expect.objectContaining({ authorId: toBinary(w.grace), pii: { body: 'Revisé los logs aquí (https://logs.example/1)' } })]);
      expect(await notes()).toEqual([]);
      expect(said(GRACE)).toEqual([]);
      const mirrored = slack.posts.filter((post) => post.text.includes('Revisé los logs'));
      expect(mirrored.map((post) => [post.channel, post.threadTs])).toEqual([['C0SUPPORT', parentTs]]);
    });

    it('mirrors a note the help desk adds in the panel into both threads', async () => {
      const escalationId = String((await escalationOf())?.['_id'] ?? '');
      const id = ((await w.as(w.http.get(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).expect(200)).body as { items: Array<{ id: string }> }).items[0]?.id as string;
      await w.as(w.http.post(`/v1/escalations/${id}/notes`), w.agent(w.ada)).send({ body: 'El cliente confirmó la tarjeta' }).expect(201);
      await deliverOutbox();

      expect(escalationId).not.toBe('');
      const mirrored = slack.posts.filter((post) => post.text.includes('El cliente confirmó la tarjeta'));
      expect(mirrored.map((post) => [post.channel, post.threadTs]).sort()).toEqual([['C0SUPPORT', parentTs], ['G0SPECIALISTS', teamTs]].sort());
    });

    it('tells whoever writes in the team\'s thread of a closed escalation that nothing was saved', async () => {
      await envelope('interactive', press(GRACE, SlackAction.RETURN_ESCALATION, value(), inTeam));
      await envelope('interactive', submission(GRACE, lastView(), { reason: { value: 'No es de facturación' } }));
      await envelope('events_api', message(GRACE, 'Una nota tarde', inTeam));

      expect(said(GRACE)).toEqual([copy.escalationReturned, copy.noEscalationForNote]);
      expect((await escalationOf())?.['notes']).toEqual([]);
    });

    // ADR-0056 §4: the help desk answers and adds notes from the ticket's thread of the product channel, never joining the team's channel.
    it('lets the help desk answer the escalation and add a note from the buttons of the steps in the ticket\'s thread', async () => {
      await envelope('interactive', press(GRACE, SlackAction.TAKE_ESCALATION, value(), inTeam));
      await envelope('interactive', press(GRACE, SlackAction.REQUEST_INFORMATION, value(), inTeam));
      await envelope('interactive', submission(GRACE, lastView(), { question: { value: '¿Qué tarjeta usó?' } }));
      await deliverOutbox();
      const step = slack.posts.find((post) => post.channel === 'C0SUPPORT' && post.threadTs === parentTs && post.text.includes('pidió información'));
      const buttons = (step?.blocks as Array<{ type: string; elements?: Array<{ action_id: string; value: string }> }>).find((block) => block.type === 'actions')?.elements ?? [];
      expect(buttons.map((button) => button.action_id)).toEqual([SlackAction.PROVIDE_ESCALATION_INFORMATION, SlackAction.ADD_ESCALATION_NOTE]);
      const stepValue = JSON.parse(buttons[0]?.value ?? '{}') as Record<string, unknown>;

      await envelope('interactive', press(ADA, SlackAction.PROVIDE_ESCALATION_INFORMATION, stepValue));
      await envelope('interactive', submission(ADA, lastView(), { escalation: { selected: String(stepValue['escalationId']) }, answer: { value: 'La Visa' } }));
      await envelope('interactive', press(ADA, SlackAction.ADD_ESCALATION_NOTE, stepValue));
      await envelope('interactive', submission(ADA, lastView(), { escalation: { selected: String(stepValue['escalationId']) }, note: { value: 'El cliente espera' } }));
      await deliverOutbox();

      expect(said(ADA)).toEqual([copy.informationProvided, copy.escalationNoteAdded]);
      expect(await escalationOf()).toMatchObject({ state: 'IN_PROGRESS', notes: [expect.objectContaining({ authorId: toBinary(w.ada), pii: { body: 'El cliente espera' } })] });
      expect(slack.posts.filter((post) => post.text.includes('El cliente espera')).map((post) => post.channel).sort()).toEqual(['C0SUPPORT', 'G0SPECIALISTS']);
    });

    it('redirects the escalation to another specialist team of the product', async () => {
      const created = await w.http.post(`/v1/products/${w.productA}/teams`).set(await world.productAdminOf(w.productA)).send({ name: 'Tecnología', level: 2 }).expect(201);
      const technology = (created.body as { id: string }).id;

      await envelope('interactive', press(GRACE, SlackAction.REDIRECT_ESCALATION, value(), inTeam));
      const view = lastView();
      expect(optionsOf(view, 'team').map((option) => option.value)).toEqual([technology]);
      await envelope('interactive', submission(GRACE, view, { team: { selected: technology }, reason: { value: 'Es un error del sistema' } }));

      expect(said(GRACE)).toEqual([copy.escalationRedirected]);
      expect(await escalationOf()).toMatchObject({ teamId: toBinary(technology), state: 'PENDING' });
    });
  });

  it('never turns a message in the thread of a shared channel into anything, and says why (golden rule 2)', async () => {
    await chooseChannel(`/v1/products/${w.productA}/slack-channel`, 'C0SHARED');
    const other = ((await w.as(w.http.post('/v1/tickets'), await w.customer({ email: SECRET_EMAIL })).send({ body: 'Otro' }).expect(201)).body as { id: string }).id;
    await deliverOutbox();
    const sharedParent = slack.posts.find((post) => post.channel === 'C0SHARED' && post.threadTs === undefined);
    expect(sharedParent?.blocks).toBeUndefined();

    await envelope('events_api', message(ADA, 'Esto no es para el cliente', { channel: 'C0SHARED', threadTs: sharedParent?.ts as string }));
    await envelope('interactive', press(ADA, SlackAction.REPLY, { ticketId: other }, { channel: 'C0SHARED', threadTs: sharedParent?.ts as string }));

    expect(said(ADA)).toEqual([copy.external, copy.external]);
    expect(await w.count('messages', { ticketId: toBinary(other), author: { type: 'AGENT', id: toBinary(w.ada) } })).toBe(0);
    expect(slack.views).toEqual([]);
  });

  it('acts once on an interaction Slack delivers again (the same envelope id)', async () => {
    const pressed = press(ADA, SlackAction.TAKE_TICKET, { ticketId });
    await envelope('interactive', pressed, 'env-same');
    await envelope('interactive', pressed, 'env-same');

    expect(said(ADA)).toEqual([copy.took]);
    expect(acks).toHaveLength(2);
  });
});
