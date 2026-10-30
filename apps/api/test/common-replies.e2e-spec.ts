import { randomBytes } from 'node:crypto';
import { commonReplySchema, commonReplySentSchema } from '@tasuke/contracts';
import type { CommonReply } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import PostalMime from 'postal-mime';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PollMailbox } from '../src/email/application/poll-mailbox.js';
import { AGENT_ACTORS } from '../src/identity/identity.tokens.js';
import { TICKET_REPLY_SETTINGS_DIRECTORY } from '../src/products/products.tokens.js';
import { DIRECTORY_CONNECTION, UNIT_OF_WORK } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER, SCHEDULER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { CLOCK } from '../src/shared/shared.tokens.js';
import { ReplyToCustomer } from '../src/ticketing/application/reply-to-customer.js';
import { RunCommonReply } from '../src/ticketing/application/run-common-reply.js';
import { AttachmentLimits } from '../src/ticketing/domain/attachment.js';
import { ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, COMMON_REPLY_REPOSITORY, MESSAGE_REPOSITORY } from '../src/ticketing/ticketing.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeAppLogger } from './fakes/fake-app-logger.js';
import { FILES } from './support/files.js';
import { FakeGoogle } from './support/fake-google-server.js';
import { connectMailbox } from './support/mailbox-connection.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import type { Headers } from './support/ticketing-world.js';

const SUPPORT = 'soporte@acme.example.com';
const CUSTOMERS = ['jane@example.org', 'joe@example.net', 'ann@example.com'];
const BODY = 'The outage is over: everything works again since 10:40.';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
await google.start();

/**
 * The common reply through the real wiring and the Gmail fake (ADR-0076 §3-7, decision of 2026-10-21): one reply per ticket through ReplyToCustomer, each to its
 * own customer alone with its own ticket's signature, all held until every one is written and then leaving together, one undo for all of them, and none ever
 * sent alone.
 */
describe('common replies through the app (ADR-0076)', () => {
  const world = configurationWorld({
    gmail: { oauth: { clientId: 'tasuke-client', clientSecret: 'tasuke-secret', redirectUri: 'https://desk.acme.example.com/mailboxes/callback' }, endpoints: google.endpoints() },
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    scheduler: { enabled: false },
  });
  const { w } = world;
  let runner: ScheduledTaskRunner;
  let admin: Headers;
  let support: string;
  let tickets: string[];
  let numbers: string[];

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });
  afterAll(async () => {
    await google.stop();
  });
  beforeEach(async () => {
    await Promise.all(
      ['support_mailboxes', 'mailbox_connection_attempts', 'mailbox_sync', 'email_conversations', 'email_sent_replies', 'attachments', 'scheduled_tasks', 'common_replies', 'ticket_relations'].map((name) =>
        w.connection.collection(name).deleteMany({}),
      ),
    );
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    google.reset();
    admin = await world.productAdminOf(w.productA);
    support = await connectMailbox(w, admin, google, SUPPORT, w.productA);
    const settings = { undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', signature: '{{agent.displayName}} · {{ticket.number}}', customerLanguage: 'es', quoteMode: 'NONE' };
    await w.as(w.http.put(`/v1/products/${w.productA}/reply-settings`), admin).send(settings).expect(204);
    for (const [index, customer] of CUSTOMERS.entries()) {
      google.deliver(SUPPORT, [`From: ${customer}`, `To: ${SUPPORT}`, 'Subject: No puedo entrar', `Message-ID: <down-${index}@example.org>`, 'Authentication-Results: mx.google.com; dkim=pass header.d=example.org', '', 'La app no carga'].join('\r\n'));
    }
    await w.app.get(PollMailbox).execute({ tenantId: TEST_TENANT_ID, mailboxId: support });
    const docs = await w.connection.collection('tickets').find({}, { sort: { number: 1 } }).toArray();
    tickets = docs.map((doc) => fromBinary(doc._id as never));
    numbers = docs.map((doc) => String(doc['number']));
    for (const other of tickets.slice(1)) await w.as(w.http.post(`/v1/tickets/${tickets[0]}/related-tickets`), w.agent(w.ada)).send({ relatedTicketId: other }).expect(200);
    await runner.runDue(); // whatever the intake scheduled (acknowledgements, ...) runs now, before the common reply
  });

  const upload = async (): Promise<string> =>
    ((await w.as(w.http.post(`/v1/tickets/${tickets[0]}/attachments`), w.agent(w.ada)).attach('file', PNG, { filename: 'estado.png', contentType: 'image/png' }).expect(201)).body as { id: string }).id;
  const send = async (extra: Record<string, unknown> = {}): Promise<string> =>
    commonReplySentSchema.parse((await w.as(w.http.post('/v1/common-replies'), w.agent(w.ada)).send({ group: { kind: 'RELATED', ticketId: tickets[0] }, ticketIds: tickets, body: BODY, ...extra }).expect(201)).body).id;
  const read = async (id: string, who = w.agent(w.ada)): Promise<CommonReply> => commonReplySchema.parse((await w.as(w.http.get(`/v1/common-replies/${id}`), who).expect(200)).body);
  const undo = async (id: string): Promise<CommonReply> => commonReplySchema.parse((await w.as(w.http.post(`/v1/common-replies/${id}/cancel`), w.agent(w.ada)).expect(200)).body);
  const ours = async () => Promise.all(google.sent(SUPPORT).map((sent) => PostalMime.parse(sent.raw))).then((mails) => mails.filter((mail) => (mail.text ?? '').includes('The outage is over')));
  const states = (view: CommonReply) => view.tickets.map((ticket) => [ticket.status, ticket.deliveryStatus]);
  /** The record and its replies as stored, for when the agents' tokens have expired with the clock. */
  const recorded = async (id: string) => {
    const doc = await w.connection.collection('common_replies').findOne({});
    expect(fromBinary(doc?._id as never)).toBe(id);
    const replies = await w.connection.collection('messages').find({ 'reply.status': { $exists: true } }).toArray();
    return { status: doc?.['status'], tickets: (doc?.['tickets'] as Array<{ status: string }>).map((ticket) => ticket.status), replies: replies.map((reply) => (reply['reply'] as { status: string }).status) };
  };
  /** The fan-out as the app wires it, writing each reply through `reply`. */
  const fanOutWith = (reply: Pick<ReplyToCustomer, 'execute'>): RunCommonReply =>
    new RunCommonReply({
      replies: w.app.get(COMMON_REPLY_REPOSITORY),
      reply,
      actors: w.app.get(AGENT_ACTORS),
      messages: w.app.get(MESSAGE_REPOSITORY),
      settings: w.app.get(TICKET_REPLY_SETTINGS_DIRECTORY),
      attachments: w.app.get(ATTACHMENT_REPOSITORY),
      store: w.app.get(ATTACHMENT_STORE),
      limits: AttachmentLimits.DEFAULTS,
      scheduler: w.app.get(SCHEDULER),
      unitOfWork: w.app.get(UNIT_OF_WORK),
      clock: w.app.get(CLOCK),
      logger: new FakeAppLogger(),
    });

  it('sends every customer exactly one e-mail, to them alone, with their own ticket signature and their own copy of the file, all at one instant', async () => {
    const id = await send({ attachmentIds: [await upload()] });
    expect((await read(id)).status).toBe('PREPARING');
    await runner.runDue(); // the fan-out
    const released = await read(id);
    expect(released).toMatchObject({ status: 'RELEASED', sendAt: new Date(w.clock.now().getTime() + 10_000).toISOString() });
    expect(states(released)).toEqual(tickets.map(() => ['PREPARED', 'SCHEDULED']));
    expect(await ours()).toEqual([]); // nothing leaves before the window ends

    w.clock.advance({ seconds: 11 });
    await runner.runDue();
    const mails = await ours();
    expect(mails).toHaveLength(3);
    for (const [index, customer] of CUSTOMERS.entries()) {
      const mine = mails.filter((mail) => mail.to?.some((to) => to.address === customer));
      expect(mine).toHaveLength(1);
      const [mail] = mine;
      expect(mail?.to?.map((to) => to.address)).toEqual([customer]);
      expect(mail?.cc ?? []).toEqual([]);
      expect(mail?.bcc ?? []).toEqual([]);
      expect(mail?.text).toContain(numbers[index]);
      for (const other of numbers.filter((_, n) => n !== index)) expect(mail?.text).not.toContain(other);
      for (const other of CUSTOMERS.filter((address) => address !== customer)) expect(JSON.stringify(mail)).not.toContain(other);
      expect(mail?.attachments.map((file) => file.filename)).toEqual(['estado.png']);
    }
    const copies = await w.connection.collection('attachments').find({ state: 'LINKED' }).toArray();
    expect(new Set(copies.map((copy) => fromBinary(copy['ticketId'] as never)))).toEqual(new Set(tickets));
    expect(states(await read(id))).toEqual(tickets.map(() => ['PREPARED', 'SENT']));

    const late = await undo(id); // after sendAt: nothing comes back, and the panel is told which left once the settling ran
    expect(late.status).toBe('CANCELLED');
    expect(states(late)).toEqual(tickets.map(() => ['PREPARED', 'SENT']));
    await runner.runDue();
    expect(states(await read(id))).toEqual(tickets.map(() => ['SENT', 'SENT']));
    const events = await w.connection.collection('outbox').find({ type: 'ticketing.common-reply-requested' }).toArray();
    expect(events.map((event): unknown => event['payload'])).toEqual([{ commonReplyId: id, productId: w.productA, ticketCount: 3 }]);
    expect(JSON.stringify(events)).not.toContain('outage');
  });

  it('cancels every reply with one undo before sendAt, and nothing reaches any customer', async () => {
    const id = await send();
    await runner.runDue();
    const view = await undo(id);
    expect(view.status).toBe('CANCELLED');
    expect(states(view)).toEqual(tickets.map(() => ['PREPARED', 'SCHEDULED'])); // one write: the replies settle in a task of their own
    await runner.runDue();
    expect(states(await read(id))).toEqual(tickets.map(() => ['CANCELLED', 'CANCELLED']));
    expect(states(await undo(id))).toEqual(tickets.map(() => ['CANCELLED', 'CANCELLED'])); // idempotent
    w.clock.advance({ seconds: 3600 }); // past the window and the hold
    await runner.runDue();
    expect(await ours()).toEqual([]);
  });

  it('names the common reply in each ticket\'s conversation, and refuses the undo of one ticket\'s reply: the undo is the common reply\'s', async () => {
    const id = await send();
    await runner.runDue();
    const prepared = (await read(id)).tickets[1];
    const ticket = (await w.as(w.http.get(`/v1/tickets/${prepared?.ticketId}`), w.agent(w.ada)).expect(200)).body as { messages: Array<{ id: string; reply: { status: string; commonReplyId?: string | null } | null }> };
    expect(ticket.messages.find((message) => message.id === prepared?.messageId)?.reply).toMatchObject({ status: 'SCHEDULED', commonReplyId: id });
    const refused = await w.as(w.http.post(`/v1/tickets/${prepared?.ticketId}/replies/${prepared?.messageId}/cancel`), w.agent(w.ada)).expect(409);
    expect(refused.headers['content-type']).toContain('application/problem+json');
    expect(w.problem(refused)).toMatchObject({ code: 'REPLY_IN_COMMON_REPLY' });
    expect(states(await read(id))).toEqual(tickets.map(() => ['PREPARED', 'SCHEDULED']));
  });

  it('sends nothing when the deliveries come due after the undo and before the settling ran', async () => {
    const id = await send();
    await runner.runDue();
    await undo(id);
    await w.connection.collection('scheduled_tasks').deleteMany({ type: 'ticketing.settle-common-reply' }); // the settling has not run (nor will)
    w.clock.advance({ seconds: 11 });
    await runner.runDue();
    expect(await ours()).toEqual([]);
    const replies = await w.connection.collection('messages').find({ 'reply.status': { $exists: true } }).toArray();
    expect(replies.map((reply) => (reply['reply'] as { status: string }).status)).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED']); // withdrawn at their delivery
    expect(states(await read(id))).toEqual(tickets.map(() => ['CANCELLED', 'CANCELLED'])); // and the delivery scheduled the settling again
  });

  it('cancels a held reply whose hold expires without a release, never sending it alone, and marks the common reply FAILED (decision of 2026-10-21)', async () => {
    const id = await send();
    const inner = w.app.get(ReplyToCustomer);
    const dying = fanOutWith({ execute: (command) => (command.ticketId === tickets[0] ? inner.execute(command) : Promise.reject(new Error('mongo went away'))) });
    await expect(dying.execute({ tenantId: TEST_TENANT_ID, commonReplyId: id, closing: false })).rejects.toThrow('mongo went away');
    await w.connection.collection('scheduled_tasks').deleteMany({ type: 'ticketing.send-common-reply' }); // every run of the fan-out died, the closing one too
    expect(states(await read(id))).toEqual([
      ['PREPARED', 'SCHEDULED'],
      ['PENDING', null],
      ['PENDING', null],
    ]);
    w.clock.advance({ seconds: 3600 }); // the hold of the reply written ends (and the agents' tokens with it: the record is read from the store)
    await runner.runDue();
    await runner.runDue();
    expect(await ours()).toEqual([]);
    expect(await recorded(id)).toEqual({ status: 'FAILED', tickets: ['CANCELLED', 'CANCELLED', 'CANCELLED'], replies: ['CANCELLED'] });
  });

  it('reports a ticket left out with its reason and still sends the others', async () => {
    const id = await send();
    await w.as(w.http.post(`/v1/tickets/${tickets[2]}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    await runner.runDue();
    const view = await read(id);
    expect(view.tickets.map((ticket) => [ticket.status, ticket.code])).toEqual([
      ['PREPARED', null],
      ['PREPARED', null],
      ['SKIPPED', 'TICKET_NOT_MODIFIABLE'],
    ]);
    w.clock.advance({ seconds: 11 });
    await runner.runDue();
    expect((await ours()).map((mail) => mail.to?.[0]?.address).sort()).toEqual(CUSTOMERS.slice(0, 2).sort());
  });

  it('writes no second reply when the fan-out runs again', async () => {
    const id = await send();
    await runner.runDue();
    await w.app.get(RunCommonReply).execute({ tenantId: TEST_TENANT_ID, commonReplyId: id, closing: false });
    expect(await w.connection.collection('messages').countDocuments({ 'reply.status': { $exists: true } })).toBe(3);
    w.clock.advance({ seconds: 11 });
    await runner.runDue();
    expect(await ours()).toHaveLength(3);
  });

  it('rolls back the reply a fan-out was writing when the undo commits first (the race on the record, real transactions)', async () => {
    const id = await send();
    const inner = w.app.get(ReplyToCustomer);
    // The fan-out stops inside the transaction of the second ticket; the undo is a request of its own (another transaction), made from outside that one.
    let inside!: () => void;
    let proceed!: () => void;
    const reachedSecond = new Promise<void>((resolve) => (inside = resolve));
    const resumed = new Promise<void>((resolve) => (proceed = resolve));
    let calls = 0;
    const racing: Pick<ReplyToCustomer, 'execute'> = {
      execute: async (command) => {
        calls += 1;
        if (calls === 2) {
          inside();
          await resumed;
        }
        return inner.execute(command);
      },
    };
    const fanOut = fanOutWith(racing);
    const running = fanOut.execute({ tenantId: TEST_TENANT_ID, commonReplyId: id, closing: false }).catch(() => 'THROWN'); // a lost race may be thrown, for a retry
    await reachedSecond;
    await undo(id);
    proceed();
    await running;
    await fanOut.execute({ tenantId: TEST_TENANT_ID, commonReplyId: id, closing: false }); // the scheduler's next run, if any, writes nothing
    const replies = await w.connection.collection('messages').find({ 'reply.status': { $exists: true } }).toArray();
    expect(replies.map((reply) => fromBinary(reply['ticketId'] as never))).toEqual([tickets[0]]);
    w.clock.advance({ seconds: 3600 }); // past the hold too
    await runner.runDue();
    expect(await ours()).toEqual([]);
    expect(await recorded(id)).toEqual({ status: 'CANCELLED', tickets: ['CANCELLED', 'CANCELLED', 'CANCELLED'], replies: ['CANCELLED'] });
  });

  it('answers every refusal with a problem: 404 to who does not see, 403 to who sees and is not the help desk, 409 for a ticket outside the group', async () => {
    const outside = await w.as(w.http.post('/v1/common-replies'), w.agent(w.ada)).send({ group: { kind: 'RELATED', ticketId: tickets[1] }, ticketIds: [tickets[1], tickets[2]], body: BODY }).expect(409);
    expect(w.problem(outside)).toMatchObject({ code: 'COMMON_REPLY_TICKETS_REFUSED', field: 'ticketIds', reason: 'NOT_IN_GROUP' });
    expect(w.problem(await w.as(w.http.post('/v1/common-replies'), w.agent(w.bob)).send({ group: { kind: 'RELATED', ticketId: tickets[0] }, ticketIds: tickets, body: BODY }).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(w.problem(await w.as(w.http.post('/v1/common-replies'), w.agent(w.sam)).send({ group: { kind: 'RELATED', ticketId: tickets[0] }, ticketIds: tickets, body: BODY }).expect(403))).toMatchObject({ code: 'COMMON_REPLY_NOT_ALLOWED' });
    expect(w.problem(await w.as(w.http.post('/v1/common-replies'), w.agent(w.ada)).send({ group: { kind: 'RELATED', ticketId: tickets[0] }, ticketIds: tickets, body: BODY, cc: ['all@example.org'] }).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const id = await send();
    expect(w.problem(await w.as(w.http.get(`/v1/common-replies/${id}`), w.agent(w.bob)).expect(404))).toMatchObject({ code: 'COMMON_REPLY_NOT_FOUND' });
    expect(w.problem(await w.as(w.http.post(`/v1/common-replies/${id}/cancel`), w.agent(w.sam)).expect(404))).toMatchObject({ code: 'COMMON_REPLY_NOT_FOUND' });
    expect(w.problem(await w.as(w.http.get('/v1/common-replies/not-an-id'), w.agent(w.ada)).expect(404))).toMatchObject({ code: 'COMMON_REPLY_NOT_FOUND' });
    await w.http.post('/v1/common-replies').send({}).expect(401);
    await w.http.get(`/v1/common-replies/${id}`).expect(401);
  });

  /** ADR-0087 §1-§3, §6: the text is markdown of the subset, checked when it is sent, and each ticket's reply names that ticket's own copies of the files. */
  describe('the markdown of the text', () => {
    it('writes every reply as MARKDOWN with its references rewritten to its own ticket copy of the image', async () => {
      const image = await upload();
      const id = await send({ body: `**${BODY}** ![estado](attachment:${image})`, attachmentIds: [image] });
      expect((await read(id)).bodyFormat).toBe('MARKDOWN');
      await runner.runDue(); // the fan-out
      expect(states(await read(id))).toEqual(tickets.map(() => ['PREPARED', 'SCHEDULED']));
      const record = await w.connection.collection('common_replies').findOne({});
      const copies = new Map((record?.['tickets'] as Array<{ ticketId: never; attachmentIds: never[] }>).map((ticket) => [fromBinary(ticket.ticketId), fromBinary(ticket.attachmentIds[0] as never)]));
      const replies = await w.connection.collection('messages').find({ 'reply.status': { $exists: true } }).toArray();
      expect(replies).toHaveLength(3);
      for (const reply of replies) {
        const copy = copies.get(fromBinary(reply['ticketId'] as never)) as string;
        expect(reply['bodyFormat']).toBe('MARKDOWN');
        expect((reply['pii'] as { markdown: string }).markdown).toBe(`**${BODY}** ![estado](attachment:${copy})`);
        expect((reply['attachmentIds'] as never[]).map((attachmentId) => fromBinary(attachmentId))).toEqual([copy]);
      }
    });

    it.each([
      ['outside the subset', () => '<b>bold</b>', () => ({}), 'HTML_NOT_ALLOWED'],
      ['a reference to a file it does not carry', () => `[report](attachment:${tickets[1]})`, () => ({}), 'ATTACHMENT_NOT_LISTED'],
    ])('refuses a text %s with 422 INVALID_MESSAGE_MARKDOWN and its reason, writing nothing', async (_, body, extra, reason) => {
      const refused = await w.as(w.http.post('/v1/common-replies'), w.agent(w.ada)).send({ group: { kind: 'RELATED', ticketId: tickets[0] }, ticketIds: tickets, body: body(), ...extra() }).expect(422);
      expect(w.problem(refused)).toMatchObject({ code: 'INVALID_MESSAGE_MARKDOWN', field: 'body', reason });
      expect(await w.connection.collection('common_replies').countDocuments({})).toBe(0);
    });

    it('refuses with 422 an inline image of a file a browser does not draw, writing nothing', async () => {
      const file = ((await w.as(w.http.post(`/v1/tickets/${tickets[0]}/attachments`), w.agent(w.ada)).attach('file', FILES.pdf, { filename: 'report.pdf', contentType: 'application/pdf' }).expect(201)).body as { id: string }).id;
      const refused = await w.as(w.http.post('/v1/common-replies'), w.agent(w.ada)).send({ group: { kind: 'RELATED', ticketId: tickets[0] }, ticketIds: tickets, body: `![report](attachment:${file})`, attachmentIds: [file] }).expect(422);
      expect(w.problem(refused)).toMatchObject({ code: 'INVALID_MESSAGE_MARKDOWN', field: 'body', reason: 'ATTACHMENT_NOT_INLINE_IMAGE' });
      expect(await w.connection.collection('common_replies').countDocuments({})).toBe(0);
    });
  });
});
