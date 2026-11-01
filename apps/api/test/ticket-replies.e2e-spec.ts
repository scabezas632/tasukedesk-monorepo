import { agentTicketViewSchema, replyCancelledSchema, replyScheduledSchema } from '@tasuke/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';

const REPLY = 'We refunded the duplicate charge on your card ending 4242';

/** Replies to the customer through the real app (ADR-0008, ADR-0048, golden rules 1, 2, 4 and 7): schedule, undo, deliver on the scheduler, effects on ReplyDelivered. */
describe('tickets through the app: replies to the customer', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock: deterministic
  let runner: ScheduledTaskRunner;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });

  const openAsCustomer = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const replyAs = (who: string, ticketId: string, body = REPLY) => w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(who)).send({ body });
  const agentView = async (ticketId: string) => agentTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body);
  const customerText = async (ticketId: string) => JSON.stringify((await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200)).body);

  it('schedules a reply for the end of the undo window, hides it from the customer, lets its author undo it, and delivers the next one', async () => {
    const ticketId = await openAsCustomer();

    // 1. Reply: 201, due in 10 s (the product default); the agents see it SCHEDULED, the customer does not see it.
    const first = replyScheduledSchema.parse((await replyAs(w.ada, ticketId).expect(201)).body);
    expect(first.sendAt).toBe(new Date(w.clock.now().getTime() + 10_000).toISOString());
    expect((await agentView(ticketId)).messages.find((m) => m.id === first.id)).toMatchObject({ visibility: 'PUBLIC', author: { type: 'AGENT', id: w.ada }, body: REPLY, reply: { status: 'SCHEDULED', sentAt: null } });
    expect(await customerText(ticketId)).not.toContain(REPLY);

    // 2. Undo: the text comes back; the reply is CANCELLED and never leaves, even once its time has come.
    const undone = replyCancelledSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/replies/${first.id}/cancel`), w.agent(w.ada)).expect(200)).body);
    expect(undone).toEqual({ id: first.id, body: REPLY, bodyFormat: 'MARKDOWN', attachments: [] }); // ADR-0087 §4: the text comes back in the format it was written in
    w.clock.advance({ seconds: 11 });
    await runner.runDue();
    expect((await agentView(ticketId)).messages.find((m) => m.id === first.id)?.reply?.status).toBe('CANCELLED');

    // 3. Reply again, and the window elapses: the scheduler delivers it (a ticket from the widget has no outbound channel: SENT once claimed).
    const second = replyScheduledSchema.parse((await replyAs(w.ada, ticketId, `${undone.body}.`).expect(201)).body);
    w.clock.advance({ seconds: 10 });
    expect(await runner.runDue()).toBe(1);
    expect((await agentView(ticketId)).messages.find((m) => m.id === second.id)?.reply).toMatchObject({ status: 'SENT', sentAt: w.clock.now().toISOString() });
    expect(await customerText(ticketId)).toContain(`${REPLY}.`);

    // 4. The effects follow ReplyDelivered, and only it (golden rule 4): the first response is the delivery, not the scheduling.
    expect((await w.stored(ticketId))?.firstResponseAt).toBeNull();
    await w.dispatcher.drain();
    expect(await w.stored(ticketId)).toMatchObject({ firstResponseAt: w.clock.now(), messageCount: 2 });
  });

  // P18: the status follows the conversation, as changes of status of the system: a delivered reply (never a scheduled one) waits for the customer, and
  // the customer's answer puts the ticket back to work in the product's REOPEN status.
  it('moves the ticket to the waiting status once the reply is delivered, and back to work when the customer answers', async () => {
    const ticketId = await openAsCustomer();
    expect((await agentView(ticketId)).statusCategory).toBe('NEW');
    await replyAs(w.ada, ticketId).expect(201);
    expect((await agentView(ticketId)).statusCategory).toBe('NEW'); // scheduled only: nothing moves (golden rule 4)
    w.clock.advance({ seconds: 10 });
    await runner.runDue();
    await w.dispatcher.drain();
    expect((await agentView(ticketId)).statusCategory).toBe('WAITING_CUSTOMER');

    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Thanks, it is still charged twice' }).expect(201);
    expect((await agentView(ticketId)).statusCategory).toBe('OPEN');
    await w.dispatcher.drain();
    const changes = (await w.audit.listByAggregate('Ticket', ticketId)).filter((e) => e.eventType === 'ticketing.ticket-status-changed');
    expect(changes.map((e) => e.actor)).toEqual([
      { type: 'SYSTEM', id: 'reply-delivered-effects' },
      { type: 'SYSTEM', id: 'customer-message' },
    ]);
  });

  it('keeps every event and audit entry free of the reply text, the signature and the customer (golden rule 7)', async () => {
    const ticketId = await openAsCustomer();
    const { id } = replyScheduledSchema.parse((await replyAs(w.ada, ticketId).expect(201)).body);
    w.clock.advance({ seconds: 10 });
    await runner.runDue();
    await w.dispatcher.drain();

    const trail = (await w.audit.listByAggregate('Message', id)).map((e) => e.eventType);
    expect(trail).toEqual(['ticketing.reply-scheduled', 'ticketing.reply-delivered']);
    const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray(), await w.connection.collection('scheduled_tasks').find({}).toArray()]);
    for (const secret of [REPLY, SECRET_BODY, SECRET_EMAIL, SECRET_NAME]) expect(everything, secret).not.toContain(secret);
  });

  describe('who may reply (golden rule 1)', () => {
    it('refuses a SUPERVISOR outside the owner team (403) and tells a specialist, an admin without a membership and an agent of another product that the ticket does not exist', async () => {
      const ticketId = await openAsCustomer();
      const tasks = await w.count('scheduled_tasks');
      expect(w.problem(await replyAs(w.sam, ticketId).expect(403)).code).toBe('REPLY_NOT_ALLOWED');
      for (const who of [w.grace, w.root, w.bob]) expect(w.problem(await replyAs(who, ticketId).expect(404)).code).toBe('TICKET_NOT_FOUND');
      expect(await w.count('messages', { 'author.type': 'AGENT', ticketId: toBinary(ticketId) })).toBe(0);
      expect(await w.count('scheduled_tasks')).toBe(tasks);
    });

    it('is for agents: a customer token is a 401', async () => {
      const ticketId = await openAsCustomer();
      await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), await w.customer()).send({ body: 'x' }).expect(401);
    });

    it('refuses a visibility, a signature or an empty body (422)', async () => {
      const ticketId = await openAsCustomer();
      for (const body of [{ body: 'x', visibility: 'INTERNAL' }, { body: 'x', signature: 'me' }, { body: '' }, {}]) {
        expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send(body).expect(422)).code).toBe('VALIDATION_FAILED');
      }
    });
  });

  describe('undo and resend', () => {
    it('lets only the author undo (403), and only while SCHEDULED (409)', async () => {
      const ticketId = await openAsCustomer();
      const { id } = replyScheduledSchema.parse((await replyAs(w.ada, ticketId).expect(201)).body);
      expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/replies/${id}/cancel`), w.agent(w.sam)).expect(403)).code).toBe('REPLY_CANCEL_NOT_ALLOWED');
      w.clock.advance({ seconds: 10 });
      await runner.runDue();
      expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/replies/${id}/cancel`), w.agent(w.ada)).expect(409)).code).toBe('REPLY_DELIVERY_STATE_CONFLICT');
    });

    /** A reply of the ticket that failed for good: delivered by the scheduler on a widget ticket, then stored as FAILED as the channel would have left it. */
    const failedReply = async (ticketId: string): Promise<string> => {
      const { id } = replyScheduledSchema.parse((await replyAs(w.ada, ticketId).expect(201)).body);
      w.clock.advance({ seconds: 10 });
      await runner.runDue(); // its task is over: the key is free
      await w.connection.collection('messages').updateOne({ _id: toBinary(id) }, { $set: { 'reply.status': 'FAILED', 'reply.failureReason': 'RETRIES_EXHAUSTED', 'reply.sentAt': null }, $inc: { version: 1 } });
      return id;
    };

    it('lets one of two resends at once win (a double click, two agents): one delivery task, never two sends', async () => {
      const ticketId = await openAsCustomer();
      const id = await failedReply(ticketId);
      const resend = (who: string) => w.as(w.http.post(`/v1/tickets/${ticketId}/replies/${id}/resend`), w.agent(who));

      const answers = await Promise.all([resend(w.ada), resend(w.ada), resend(w.ada)]);

      expect(answers.map((res) => res.status).sort()).toEqual([200, 409, 409]);
      for (const res of answers.filter((r) => r.status === 409)) expect(['REPLY_DELIVERY_IN_PROGRESS', 'REPLY_DELIVERY_STATE_CONFLICT']).toContain(w.problem(res).code);
      expect(await w.count('scheduled_tasks', { 'payload.messageId': id, status: 'PENDING' })).toBe(1);
      expect(await w.count('outbox', { type: 'ticketing.reply-resent', aggregateId: toBinary(id) })).toBe(1);
    });

    it('resends only a FAILED reply (409 otherwise), and answers 404 for a message that is not a reply of the ticket', async () => {
      const ticketId = await openAsCustomer();
      const { id } = replyScheduledSchema.parse((await replyAs(w.ada, ticketId).expect(201)).body);
      expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/replies/${id}/resend`), w.agent(w.ada)).expect(409)).code).toBe('REPLY_DELIVERY_STATE_CONFLICT');
      const note = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: 'internal' }).expect(201)).body as { id: string }).id;
      for (const action of ['cancel', 'resend']) {
        expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/replies/${note}/${action}`), w.agent(w.ada)).expect(404)).code).toBe('MESSAGE_NOT_FOUND');
      }
    });
  });
});
