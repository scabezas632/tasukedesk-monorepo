import { randomBytes } from 'node:crypto';
import { customFieldCreatedSchema } from '@tasuke/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeSlackServer } from './support/fake-slack-server.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NOTE } from './support/ticketing-world.js';

const BOT = 'xoxb-e2e-bot';
const APP = 'xapp-e2e-app';
const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };

/** docs/06, ADR-0054 §8 through the real app, the outbox, the scheduler and a fake of Slack: a thread per ticket, its updates as replies. */
describe('the Slack thread of a ticket', () => {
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

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });
  beforeEach(async () => {
    slack.reset();
    slack.addChannel({ id: 'C0SUPPORT', name: 'soporte-aaa' });
    slack.addChannel({ id: 'C0SHARED', name: 'acme-compartido', isExtShared: true });
    await Promise.all(['slack_channel_bindings', 'slack_threads', 'scheduled_tasks', 'integration_settings', 'custom_field_catalogs'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.http.put('/v1/installation/slack').set(world.owner).send({ botToken: BOT, appToken: APP }).expect(200);
  });

  /** Lets the outbox reach the Slack consumer, then runs the post tasks, each channel at its pace (a second apart). */
  const deliver = async (): Promise<void> => {
    await w.dispatcher.drain();
    for (let round = 0; round < 10; round += 1) {
      await runner.runDue();
      w.clock.advance({ seconds: 1 });
    }
  };
  const chooseProductChannel = async (channelId: string) => w.http.put(`/v1/products/${w.productA}/slack-channel`).set(await world.productAdminOf(w.productA)).send({ channelId }).expect(200);
  const openAsCustomer = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer({ email: SECRET_EMAIL })).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;

  it('opens a thread in the product channel and mirrors the updates as replies, never the contact\'s e-mail', async () => {
    await chooseProductChannel('C0SUPPORT');
    const ticketId = await openAsCustomer();
    await deliver();

    await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
    // In the same instant, so their posts are due together: the thread still tells them in the order they happened.
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
    await deliver();

    const [parent, ...replies] = slack.posts;
    expect(parent).toMatchObject({ channel: 'C0SUPPORT', threadTs: undefined });
    expect(parent?.text).toContain('*AAA-');
    expect(parent?.text).toContain(`<https://desk.example.com/inbox/${ticketId}|Abrir en Tasuke Desk>`);
    expect(replies.map((reply) => reply.threadTs)).toEqual([parent?.ts, parent?.ts, parent?.ts]);
    // ADR-0138: the thread starts with the description, the mirror of the message that opened the ticket; the updates follow it.
    expect(replies[0]?.text.split('\n')[0]).toMatch(/^:speech_balloon: .+ escribió:$/);
    expect(replies[0]?.text).toContain('Canary body: my card ends in 4242');
    expect(replies.slice(1).map((reply) => reply.text.split('\n')[0])).toEqual([':bust_in_silhouette: Asignado a Ada Lovelace', ':memo: Nota interna de Ada Lovelace:']);
    expect(JSON.stringify(slack.posts)).not.toContain(SECRET_EMAIL);
    expect(slack.calls.filter((call) => call.method === 'chat.postMessage').every((call) => call.token === BOT)).toBe(true);
  });

  // SP-18: an escalation opens the ticket's thread in the channel of the team it reaches and tells its steps in the ticket's thread, never its texts.
  it('opens the thread of an escalated ticket in the team channel and tells the escalation in the product thread', async () => {
    slack.addChannel({ id: 'G0SPECIALISTS', name: 'especialistas' });
    await chooseProductChannel('C0SUPPORT');
    const team = (await w.teamIdsOf(w.grace))[0] as string;
    await w.http.put(`/v1/teams/${team}/slack-channel`).set(await world.productAdminOf(w.productA)).send({ channelId: 'G0SPECIALISTS' }).expect(200);
    const ticketId = await openAsCustomer();
    await deliver();
    const escalated = await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: team, reason: 'Canary reason', summary: 'Canary summary' }).expect(201);
    await w.as(w.http.post(`/v1/escalations/${(escalated.body as { escalationId: string }).escalationId}/take`), w.agent(w.grace)).expect(200);
    await deliver();

    const teamThread = slack.posts.filter((posted) => posted.channel === 'G0SPECIALISTS');
    expect(teamThread).toMatchObject([{ threadTs: undefined }]);
    expect(teamThread[0]?.text).toContain(`<https://desk.example.com/inbox/${ticketId}|Abrir en Tasuke Desk>`);
    const productReplies = slack.posts.filter((posted) => posted.channel === 'C0SUPPORT' && posted.threadTs !== undefined).map((reply) => reply.text);
    expect(productReplies).toEqual(expect.arrayContaining([':arrow_heading_up: Ticket derivado a un equipo especialista', ':raising_hand: El equipo especialista tomó la derivación']));
    expect(JSON.stringify(slack.posts)).not.toMatch(/Canary reason|Canary summary/);
  });

  // ADR-0070: once the organization turns the message content in integrations on, the opening of an escalation carries its reason and summary in the product
  // thread, with the customer's e-mail replaced (§6).
  it('shows the reason and the summary of an escalation once the organization turns the content on, never the customer\'s e-mail', async () => {
    await chooseProductChannel('C0SUPPORT');
    const team = (await w.teamIdsOf(w.grace))[0] as string;
    await w.http.put('/v1/installation/integration-content').set(world.owner).send({ contentInIntegrations: true }).expect(200);
    const ticketId = await openAsCustomer();
    await deliver();
    await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: team, reason: `Canary reason, wrote to ${SECRET_EMAIL}`, summary: 'Canary summary' }).expect(201);
    await deliver();

    const opened = slack.posts.find((posted) => posted.channel === 'C0SUPPORT' && posted.text.startsWith(':arrow_heading_up:'));
    expect(opened?.text).toBe([':arrow_heading_up: Ticket derivado a un equipo especialista', '*Motivo*', '> Canary reason, wrote to [correo del cliente]', '*Resumen*', '> Canary summary'].join('\n'));
    expect(JSON.stringify(slack.posts)).not.toContain(SECRET_EMAIL);
  });

  // ADR-0070 §2: the specialists read in their own channel the opening, the question they asked and the help desk's answer.
  it('tells the team channel the opening, the question and the answer once the content is on', async () => {
    slack.addChannel({ id: 'G0SPECIALISTS', name: 'especialistas' });
    await chooseProductChannel('C0SUPPORT');
    const team = (await w.teamIdsOf(w.grace))[0] as string;
    await w.http.put(`/v1/teams/${team}/slack-channel`).set(await world.productAdminOf(w.productA)).send({ channelId: 'G0SPECIALISTS' }).expect(200);
    await w.http.put('/v1/installation/integration-content').set(world.owner).send({ contentInIntegrations: true }).expect(200);
    const ticketId = await openAsCustomer();
    await deliver();
    const escalated = await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: team, reason: 'Canary reason', summary: 'Canary summary' }).expect(201);
    const escalationId = (escalated.body as { escalationId: string }).escalationId;
    await w.as(w.http.post(`/v1/escalations/${escalationId}/take`), w.agent(w.grace)).expect(200);
    await w.as(w.http.post(`/v1/escalations/${escalationId}/request-information`), w.agent(w.grace)).send({ question: 'Canary question' }).expect(200);
    await w.as(w.http.post(`/v1/escalations/${escalationId}/provide-information`), w.agent(w.ada)).send({ answer: 'Canary answer' }).expect(200);
    await deliver();

    const teamReplies = slack.posts.filter((posted) => posted.channel === 'G0SPECIALISTS' && posted.threadTs !== undefined).map((reply) => reply.text);
    expect(teamReplies).toEqual([
      [':arrow_heading_up: Derivación recibida por este equipo', '*Motivo*', '> Canary reason', '*Resumen*', '> Canary summary'].join('\n'),
      [':question: El equipo especialista pidió información a la mesa de ayuda', '> Canary question'].join('\n'),
      [':speech_balloon: La mesa de ayuda respondió a la derivación', '> Canary answer'].join('\n'),
    ]);
    const productReplies = slack.posts.filter((posted) => posted.channel === 'C0SUPPORT' && posted.threadTs !== undefined).map((reply) => reply.text);
    expect(productReplies).toEqual(expect.arrayContaining([[':question: El equipo especialista pidió información a la mesa de ayuda', '> Canary question'].join('\n')]));
  });

  it('posts once per event: a redelivered outbox event schedules nothing more', async () => {
    await chooseProductChannel('C0SUPPORT');
    await openAsCustomer();
    await deliver();
    await w.connection.collection('outbox').updateMany({}, { $set: { status: 'pending', attempts: 0 } });
    await deliver();

    expect(slack.posts).toHaveLength(2); // the parent and the description, each once
  });

  it('never sends the text of a message or an internal note to a Slack Connect channel (golden rule 2)', async () => {
    await chooseProductChannel('C0SHARED');
    const ticketId = await openAsCustomer();
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer({ email: SECRET_EMAIL })).send({ body: 'CANARY-FOLLOW-UP' }).expect(201);
    await deliver();

    expect(slack.posts.map((post) => post.channel)).toEqual(['C0SHARED', 'C0SHARED']);
    const text = JSON.stringify(slack.posts);
    for (const secret of [SECRET_BODY, SECRET_NOTE, 'CANARY-FOLLOW-UP', SECRET_EMAIL, 'Jane']) expect(text).not.toContain(secret);
  });

  it('waits out a 429 at its Retry-After and posts then', async () => {
    await chooseProductChannel('C0SUPPORT');
    slack.rateLimit('chat.postMessage', 30);
    await openAsCustomer();

    await deliver();
    expect(slack.posts).toHaveLength(0);
    w.clock.advance({ seconds: 30 });
    await deliver();
    expect(slack.posts).toHaveLength(2); // the parent and the description, in this order
  });

  it('posts nothing without a channel, nor once Slack is disconnected (ADR-0037)', async () => {
    await openAsCustomer();
    await deliver();
    await chooseProductChannel('C0SUPPORT');
    await w.http.delete('/v1/installation/slack').set(world.owner).expect(204);
    await openAsCustomer();
    await deliver();

    expect(slack.posts).toEqual([]);
    expect(await w.count('scheduled_tasks', { type: 'slack.post-thread-update', status: 'PENDING' })).toBe(0);
  });
  // ADR-0118 §12, Q11: the values of the fields shared with integrations in the parent, internal channels only; a TEXT only with the content on.
  describe('the shared custom field values', () => {
    const NOT_SHARED = 'CANARY-NOT-SHARED';
    const addField = async (body: object): Promise<string> =>
      customFieldCreatedSchema.parse((await w.as(w.http.post(`/v1/products/${w.productA}/custom-fields`), await world.productAdminOf(w.productA)).send(body).expect(201)).body).id;
    const openWithFields = async (): Promise<string> =>
      (
        (await w
          .as(w.http.post('/v1/tickets'), await w.customer({ email: SECRET_EMAIL }))
          .send({ body: SECRET_BODY, customFields: { platform: 'app', notes: `Canary note, write to ${SECRET_EMAIL}`, internalCode: NOT_SHARED } })
          .expect(201)).body as { id: string }
      ).id;

    beforeEach(async () => {
      await addField({ key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }], sharedWithIntegrations: true });
      await addField({ key: 'notes', label: 'Notas', type: 'TEXT', sharedWithIntegrations: true });
      await addField({ key: 'internalCode', label: 'Código', type: 'TEXT' });
    });

    it('lists the shared option values in an internal parent, and a TEXT one only once the content is on, never the e-mail', async () => {
      await chooseProductChannel('C0SUPPORT');
      await openWithFields();
      await deliver();
      await w.http.put('/v1/installation/integration-content').set(world.owner).send({ contentInIntegrations: true }).expect(200);
      await openWithFields();
      await deliver();

      const [off, on] = slack.posts.filter((posted) => posted.threadTs === undefined).map((posted) => posted.text.split('\n'));
      expect(off).toContain('• Plataforma: App móvil');
      expect(off?.some((line) => line.startsWith('• Notas'))).toBe(false);
      expect(on).toEqual(expect.arrayContaining(['• Plataforma: App móvil', '• Notas: Canary note, write to [correo del cliente]']));
      const text = JSON.stringify(slack.posts);
      for (const secret of [NOT_SHARED, 'Código', SECRET_EMAIL]) expect(text).not.toContain(secret);
    });

    it('lists a shared MULTI_SELECT by the labels of its options (Q8, Q11)', async () => {
      await addField({ key: 'modules', label: 'Módulos', type: 'MULTI_SELECT', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }], sharedWithIntegrations: true });
      await chooseProductChannel('C0SUPPORT');
      await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, customFields: { modules: ['costos', 'planos'] } }).expect(201);
      await deliver();

      const [parent] = slack.posts.filter((posted) => posted.threadTs === undefined).map((posted) => posted.text.split('\n'));
      expect(parent).toContain('• Módulos: Costos, Planos');
    });

    // ADR-0118 §12: a later change of the values edits the parents already posted (the ticket's and the escalation's in the team channel), never posts one.
    describe('after a change of the values', () => {
      const editFields = async (ticketId: string, values: object) => w.as(w.http.put(`/v1/tickets/${ticketId}/custom-fields`), w.agent(w.ada)).send({ values }).expect(200);
      const parentEdits = () => slack.calls.filter((call) => call.method === 'chat.update');

      it('edits the ticket parent and the team parent with the values now, keeping the rest of each, and opens no thread', async () => {
        slack.addChannel({ id: 'G0SPECIALISTS', name: 'especialistas' });
        await chooseProductChannel('C0SUPPORT');
        const team = (await w.teamIdsOf(w.grace))[0] as string;
        await w.http.put(`/v1/teams/${team}/slack-channel`).set(await world.productAdminOf(w.productA)).send({ channelId: 'G0SPECIALISTS' }).expect(200);
        await w.http.put('/v1/installation/integration-content').set(world.owner).send({ contentInIntegrations: true }).expect(200);
        const ticketId = await openWithFields();
        await deliver();
        await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: team, reason: 'Canary reason', summary: 'Canary summary' }).expect(201);
        await deliver();
        const before = slack.posts.filter((posted) => posted.threadTs === undefined).map((posted) => ({ channel: posted.channel, ts: posted.ts, text: posted.text }));
        const postsBefore = slack.posts.length;

        await editFields(ticketId, { platform: 'web', notes: `Otra nota, a ${SECRET_EMAIL}` });
        await deliver();

        expect(slack.posts).toHaveLength(postsBefore);
        expect(parentEdits().map((call) => [call.body['channel'], call.body['ts']])).toEqual(before.map((parent) => [parent.channel, parent.ts]));
        for (const parent of before) {
          const now = slack.posts.find((posted) => posted.ts === parent.ts)?.text ?? '';
          expect(now.split('\n')).toEqual(expect.arrayContaining(['• Plataforma: Web', '• Notas: Otra nota, a [correo del cliente]']));
          // Composed again as now: the status too (the escalation put the ticket on hold); every other fact as it was.
          expect(now.split('\n')).toContain('Estado: En espera');
          const facts = (text: string) => text.split('\n').filter((line) => !line.startsWith('•') && !line.startsWith('Estado:'));
          expect(facts(now)).toEqual(facts(parent.text));
        }
        const text = JSON.stringify([...slack.posts, ...slack.calls]);
        for (const secret of [NOT_SHARED, SECRET_EMAIL]) expect(text).not.toContain(secret);
      });

      it('leaves a Slack Connect parent untouched', async () => {
        await chooseProductChannel('C0SHARED');
        const ticketId = await openWithFields();
        await deliver();

        await editFields(ticketId, { platform: 'web' });
        await deliver();

        expect(parentEdits()).toEqual([]);
        expect(slack.posts).toHaveLength(1);
      });

      it('edits each parent once: a redelivered outbox event schedules nothing more', async () => {
        await chooseProductChannel('C0SUPPORT');
        const ticketId = await openWithFields();
        await deliver();
        await editFields(ticketId, { platform: 'web' });
        await deliver();
        await w.connection.collection('outbox').updateMany({}, { $set: { status: 'pending', attempts: 0 } });
        await deliver();

        expect(parentEdits()).toHaveLength(1);
        expect(slack.posts).toHaveLength(2); // the parent and the description: an edit posts nothing
      });
    });

    it('gives a Slack Connect channel none of them, whatever the content setting (golden rule 2)', async () => {
      await w.http.put('/v1/installation/integration-content').set(world.owner).send({ contentInIntegrations: true }).expect(200);
      await chooseProductChannel('C0SHARED');
      await openWithFields();
      await deliver();

      expect(slack.posts.map((posted) => posted.channel)).toEqual(['C0SHARED']);
      const text = JSON.stringify(slack.posts);
      for (const secret of ['Plataforma', 'App móvil', 'Canary note', NOT_SHARED, SECRET_EMAIL]) expect(text).not.toContain(secret);
    });
  });
});
