import { ticketMovedToProductSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import type request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { SupportMailboxRepository } from '../src/email/domain/support-mailbox.repository.js';
import { SupportMailbox } from '../src/email/domain/support-mailbox.js';
import { SUPPORT_MAILBOX_REPOSITORY } from '../src/email/email.tokens.js';
import { AddTopic } from '../src/products/application/add-topic.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { DomainContextFactory } from '../src/shared/kernel/domain-context.js';
import type { SealedSecret } from '../src/shared/kernel/sealed-secret.js';
import { DOMAIN_CONTEXT_FACTORY } from '../src/shared/shared.tokens.js';
import { expectOk } from './support/result.js';
import { admin, adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, SECRET_NOTE, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';
import { seedTriageTicket } from './support/triage-seed.mjs';

/** What the agent writes as the reason: an internal note in both tickets, never echoed by a problem, an event or the audit trail. */
const SECRET_REASON = 'Canary reason: the customer wrote to the wrong product';

/**
 * Moving a ticket to another product through the real app (ADR-0095): the origin is discarded as MOVED and a linked ticket opens in the destination with the
 * conversation the customer saw, the notes the agent chose and the reason; a repeat answers the same ticket; every refusal of §2 and §9 reaches HTTP with its
 * code and fixed reason, and no problem repeats a value of the request.
 */
describe('tickets through the app: POST /v1/tickets/:id/product-move', () => {
  const w = ticketingWorld();

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const addNote = async (ticketId: string, body = SECRET_NOTE): Promise<string> =>
    ((await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body }).expect(201)).body as { id: string }).id;
  const move = (ticketId: string, body: object, who = w.agent(w.ada)): request.Test => w.as(w.http.post(`/v1/tickets/${ticketId}/product-move`), who).send(body);
  const toB = (extra: object = {}) => ({ productId: w.productB, reason: SECRET_REASON, ...extra });
  const bodyOf = (message: Record<string, unknown>): string | undefined => (message['pii'] as { body?: string } | undefined)?.body;
  const messagesOf = (ticketId: string) => w.connection.collection('messages').find({ ticketId: toBinary(ticketId) }).sort({ createdAt: 1, _id: 1 }).toArray();
  /** The problem of a refusal, asserting it carries no value of the request (golden rule 7, ADR-0095 §9). */
  const refused = (res: request.Response, ...values: string[]) => {
    const text = JSON.stringify(res.body);
    for (const value of [SECRET_REASON, SECRET_NOTE, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ...values]) expect(text, value).not.toContain(value);
    return w.problem(res);
  };
  const connectMailboxOf = async (productId: string, mode: 'ACTIVE' | 'READ_ONLY' = 'ACTIVE'): Promise<void> => {
    const ctx = w.app.get<DomainContextFactory>(DOMAIN_CONTEXT_FACTORY).create({ actor: admin });
    const mailbox = expectOk(SupportMailbox.register({ address: 'soporte-b@acme.example.com', aliases: [], productId }, ctx));
    mailbox.connect('v1.sealed' as SealedSecret, ctx);
    if (mode === 'READ_ONLY') expectOk(mailbox.update({ mode: 'READ_ONLY' }, ctx));
    expectOk(await w.app.get<SupportMailboxRepository>(SUPPORT_MAILBOX_REPOSITORY).save(mailbox));
  };
  const clearMailboxes = async (): Promise<void> => {
    await w.connection.collection('support_mailboxes').deleteMany({});
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
  };
  const asEmailTicket = (ticketId: string) => w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { source: 'EMAIL' } });
  // A connected mailbox outlives the world's per-test cleanup: it goes after every test, even one whose assertion failed.
  afterEach(clearMailboxes);

  const GROUP = '00000000-0000-7000-8000-0000000000d1';
  const ALIAS = '00000000-0000-7000-8000-0000000000d3';
  /** ADR-0116 §13: the ticket entered through a group whose members are `members` now (the group is seeded as stored: its HTTP routes are another slice's). */
  const enterThroughGroup = async (ticketId: string, members: readonly string[]): Promise<void> => {
    const tenantId: unknown = (await w.stored(ticketId))?.['tenantId'];
    const at = new Date('2026-11-17T09:00:00.000Z');
    await w.connection.collection('product_groups').insertOne({ _id: toBinary(GROUP) as never, tenantId, version: 1, name: 'Portal Acme', members: members.map(toBinary), aliases: [], createdAt: at, updatedAt: at });
    await w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { groupId: toBinary(GROUP), aliasId: toBinary(ALIAS), aliasLabel: 'Facturación' } });
  };
  afterEach(() => w.connection.collection('product_groups').deleteMany({}));

  it('discards the origin as MOVED and opens the new ticket in the destination with the public conversation, the chosen note and the reason: 200 with both ids and the number', async () => {
    const fromTicketId = await openTicket();
    const carried = await addNote(fromTicketId);
    await addNote(fromTicketId, 'A note that stays behind');
    const res = await move(fromTicketId, toB({ noteIds: [carried.toUpperCase()] })).expect(200);
    const answer = ticketMovedToProductSchema.parse(res.body);
    expect(res.body).toEqual(answer); // nothing beyond the contract
    expect(answer).toMatchObject({ fromTicketId, number: 'BBB-1' });
    const { toTicketId } = answer;
    const [helpDeskB] = await w.teamIdsOf(w.bob);

    expect(await w.stored(fromTicketId)).toMatchObject({ state: 'DISCARDED', productId: toBinary(w.productA), discard: { reason: 'MOVED', movedToTicketId: toBinary(toTicketId) } });
    expect(await w.stored(toTicketId)).toMatchObject({ number: 'BBB-1', productId: toBinary(w.productB), ownerTeamId: toBinary(helpDeskB as string), statusCategory: 'NEW', origin: { kind: 'MOVE', ticketId: toBinary(fromTicketId) } });

    const copies = await messagesOf(toTicketId);
    expect(copies.map((m): unknown[] => [m['visibility'] as unknown, bodyOf(m)])).toEqual([
      ['PUBLIC', SECRET_BODY],
      ['INTERNAL', SECRET_NOTE],
      ['INTERNAL', SECRET_REASON],
    ]);
    expect(copies[0]?.['copiedFrom']).toMatchObject({ ticketId: toBinary(fromTicketId) });
    expect((await messagesOf(fromTicketId)).map(bodyOf)).toEqual([SECRET_BODY, SECRET_NOTE, 'A note that stays behind', SECRET_REASON]);

    // Golden rule 2 through the views: the new ticket is B's help desk's, and the origin's agent reads it as discarded MOVED.
    expect(((await w.as(w.http.get(`/v1/tickets/${fromTicketId}`), w.agent(w.ada)).expect(200)).body as { discard: unknown }).discard).toMatchObject({ reason: 'MOVED' });
    await w.as(w.http.get(`/v1/tickets/${toTicketId}`), w.agent(w.bob)).expect(200);
  });

  it('is idempotent: moving it again to the same product answers the same ticket with 200 and writes nothing, even with the version read before the move', async () => {
    const ticketId = await openTicket();
    const { version } = (await w.stored(ticketId)) as unknown as { version: number };
    const first = (await move(ticketId, toB({ expectedVersion: version })).expect(200)).body as unknown;
    const counts = async () => [await w.count('tickets'), await w.count('messages'), await w.count('outbox')];
    const before = await counts();
    expect((await move(ticketId, toB({ expectedVersion: version })).expect(200)).body).toEqual(first);
    expect((await move(ticketId, toB()).expect(200)).body).toEqual(first);
    expect(await counts()).toEqual(before);

    // To another product it is out of the work; restoring or discarding it again names the fixed reason, never a value.
    const elsewhere = refused(await move(ticketId, { productId: w.productEmpty, reason: SECRET_REASON }).expect(409), w.productEmpty);
    expect(elsewhere).toMatchObject({ code: 'TICKET_NOT_MOVABLE', reason: 'DISCARDED' });
    expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/restore`), w.agent(w.ada)).expect(409))).toMatchObject({ code: 'TICKET_NOT_RESTORABLE', reason: 'MOVED' });
    expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(409))).toMatchObject({ code: 'TICKET_NOT_DISCARDABLE', reason: 'ALREADY_DISCARDED' });
  });

  // ADR-0095 section 7: the customer's widget keeps the old ticket; a message there is refused with the fixed reason MOVED, never the ticket it became.
  it('refuses a late message of the customer to the moved ticket with 409 CONVERSATION_CLOSED (MOVED), storing nothing and naming no ticket', async () => {
    const ticketId = await openTicket();
    const { toTicketId, number } = (await move(ticketId, toB()).expect(200)).body as { toTicketId: string; number: string };
    const before = [await w.count('messages'), await w.count('outbox')];
    const res = await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: SECRET_BODY }).expect(409);
    expect(refused(res, toTicketId, number, w.productB)).toMatchObject({ code: 'CONVERSATION_CLOSED', reason: 'MOVED' });
    expect([await w.count('messages'), await w.count('outbox')]).toEqual(before);
  });

  it('refuses the ticket\'s own product with 409 TICKET_NOT_MOVABLE (SAME_PRODUCT) and writes nothing', async () => {
    const ticketId = await openTicket();
    const before = await w.stored(ticketId);
    const problem = refused(await move(ticketId, { productId: w.productA, reason: SECRET_REASON }).expect(409), w.productA);
    expect(problem).toMatchObject({ status: 409, code: 'TICKET_NOT_MOVABLE', reason: 'SAME_PRODUCT' });
    expect(problem).not.toHaveProperty('field');
    expect(await w.stored(ticketId)).toEqual(before);
    expect(await w.count('tickets')).toBe(1);
  });

  it('refuses a ticket with an open escalation with 409 TICKET_NOT_MOVABLE (OPEN_ESCALATIONS)', async () => {
    const ticketId = await openTicket();
    const [specialists] = await w.teamIdsOf(w.grace);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Duplicated charge', summary: 'Canary summary' }).expect(201);
    expect(refused(await move(ticketId, toB()).expect(409), w.productB)).toMatchObject({ code: 'TICKET_NOT_MOVABLE', reason: 'OPEN_ESCALATIONS' });
    expect(await w.count('tickets')).toBe(1);
  });

  it('refuses a ticket with a public reply in its undo window with 409 TICKET_NOT_MOVABLE (REPLY_PENDING)', async () => {
    const ticketId = await openTicket();
    await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body: 'We are on it' }).expect(201);
    expect(refused(await move(ticketId, toB()).expect(409))).toMatchObject({ code: 'TICKET_NOT_MOVABLE', reason: 'REPLY_PENDING' });
    expect(await w.count('tickets')).toBe(1);
  });

  it('moves an e-mail ticket only to a product whose own mailbox is connected: 409 TICKET_NOT_MOVABLE (DESTINATION_HAS_NO_MAILBOX) before, 200 after', async () => {
    await clearMailboxes();
    const ticketId = await openTicket();
    await asEmailTicket(ticketId);
    expect(refused(await move(ticketId, toB()).expect(409), w.productB)).toMatchObject({ code: 'TICKET_NOT_MOVABLE', reason: 'DESTINATION_HAS_NO_MAILBOX' });
    expect(await w.count('tickets')).toBe(1);
    await connectMailboxOf(w.productB); // the e-mail context answers through the plugged directory, not the closed default
    expect(ticketMovedToProductSchema.parse((await move(ticketId, toB()).expect(200)).body)).toMatchObject({ fromTicketId: ticketId, number: 'BBB-1' });
  });

  it('refuses an e-mail ticket to a product whose mailbox is connected in READ_ONLY mode, which never sends: 409 TICKET_NOT_MOVABLE (DESTINATION_HAS_NO_MAILBOX)', async () => {
    await clearMailboxes();
    await connectMailboxOf(w.productB, 'READ_ONLY');
    const ticketId = await openTicket();
    await asEmailTicket(ticketId);
    expect(refused(await move(ticketId, toB()).expect(409), w.productB)).toMatchObject({ code: 'TICKET_NOT_MOVABLE', reason: 'DESTINATION_HAS_NO_MAILBOX' });
    expect(await w.count('tickets')).toBe(1);
  });

  it('refuses a ticket in triage with 409 TICKET_NOT_MOVABLE (PENDING_TRIAGE) to the triage team, and tells everybody else it does not exist', async () => {
    const triage = await seedTriageTicket(w.connection.db as NonNullable<typeof w.connection.db>, { email: SECRET_EMAIL });
    expect(refused(await move(triage.id, toB()).expect(409))).toMatchObject({ code: 'TICKET_NOT_MOVABLE', reason: 'PENDING_TRIAGE' });
    for (const who of [w.sam, w.root]) expect(refused(await move(triage.id, toB(), w.agent(who)).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
  });

  it('is the owner help desk\'s: a supervisor outside it gets 403 TICKET_MOVE_NOT_ALLOWED, a specialist, a platform admin and another product\'s agent get 404', async () => {
    const ticketId = await openTicket();
    expect(refused(await move(ticketId, toB(), w.agent(w.sam)).expect(403))).toMatchObject({ code: 'TICKET_MOVE_NOT_ALLOWED' });
    for (const who of [w.grace, w.root, w.bob]) expect(refused(await move(ticketId, toB(), w.agent(who)).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(refused(await move(UNKNOWN, toB()).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(await w.stored(ticketId)).toMatchObject({ state: 'PRODUCT' });
  });

  it('is the agents\' alone: a customer token, a key and no credentials are refused at the door (401)', async () => {
    const ticketId = await openTicket();
    await move(ticketId, toB(), await w.customer()).expect(401);
    await move(ticketId, toB(), w.service(w.serviceKeyA)).expect(401);
    await w.http.post(`/v1/tickets/${ticketId}/product-move`).send(toB()).expect(401);
    expect(await w.count('tickets')).toBe(1);
  });

  it('refuses a destination that does not exist (404 PRODUCT_NOT_FOUND) or takes no tickets (409 PRODUCT_NOT_ACCEPTING_TICKETS), a topic that is not one of it (422), and a stale version (409), never naming them', async () => {
    const ticketId = await openTicket();
    expect(refused(await move(ticketId, { productId: UNKNOWN, reason: SECRET_REASON }).expect(404), UNKNOWN)).toMatchObject({ code: 'PRODUCT_NOT_FOUND', detail: 'The product does not exist' });
    expect(refused(await move(ticketId, { productId: w.productEmpty, reason: SECRET_REASON }).expect(409), w.productEmpty)).toMatchObject({ code: 'PRODUCT_NOT_ACCEPTING_TICKETS', detail: 'The product does not take tickets' });
    const topicOfA = expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(w.productA), productId: w.productA, name: 'Facturación', parentTopicId: null })).topicId;
    expect(refused(await move(ticketId, toB({ topicId: topicOfA })).expect(422), topicOfA)).toMatchObject({ code: 'TOPIC_NOT_AVAILABLE' });
    expect(refused(await move(ticketId, toB({ expectedVersion: 99 })).expect(409))).toMatchObject({ code: 'CONCURRENT_MODIFICATION' });
    const note = await addNote(ticketId);
    const customerMessage = fromBinary((await messagesOf(ticketId))[0]?.['_id'] as never);
    // A note that is not one of the ticket's agent notes is refused as the field, never which one.
    const notNoteRes = await move(ticketId, toB({ noteIds: [note, customerMessage] })).expect(422);
    refused(notNoteRes, customerMessage);
    const notNote = validationProblemDetailsSchema.parse(notNoteRes.body);
    expect(notNote.errors).toEqual([{ pointer: '#/noteIds', detail: 'validation.invalid' }]);
    expect(notNoteRes.body).not.toHaveProperty('field');
    expect(await w.count('tickets')).toBe(1);
  });

  it.each([
    ['no body', {}],
    ['an empty reason', { reason: '' }],
    ['a reason of blanks', { reason: '   ' }],
    ['a reason over 2000 characters', { reason: 'a'.repeat(2001) }],
    ['a destination that is not an id', { productId: 'Canary product' }],
    ['more than 50 notes', { noteIds: Array.from({ length: 51 }, (_, n) => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`) }],
    ['the same note twice', { noteIds: [UNKNOWN, UNKNOWN] }],
    ['a field outside the contract', { ownerTeamId: UNKNOWN }],
  ])('answers 422 VALIDATION_FAILED for %s, without echoing it', async (_, override) => {
    const ticketId = await openTicket();
    const body = Object.keys(override).length === 0 ? {} : toB(override);
    const res = await move(ticketId, body).expect(422);
    const problem = validationProblemDetailsSchema.parse(res.body);
    expect(problem.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(res.body)).not.toMatch(/Canary/);
    expect(await w.count('tickets')).toBe(1);
  });

  // ADR-0095 §4, §5, §8 (T8): each view names the other ticket by number, its id only to a reader of it; the copies say what they copy; each history tells the move.
  it('links the two tickets in their views and their histories by number, the id only for whoever reads the other ticket, and never to the customer', async () => {
    const fromTicketId = await openTicket();
    const { toTicketId } = ticketMovedToProductSchema.parse((await move(fromTicketId, toB()).expect(200)).body);
    await w.dispatcher.drain();

    const origin = (await w.as(w.http.get(`/v1/tickets/${fromTicketId}`), w.agent(w.ada)).expect(200)).body as Record<string, unknown>;
    expect(origin['movedTo']).toEqual({ number: 'BBB-1', ticketId: null }); // Ada has no role in B: she sees the number, not the link
    const moved = (await w.as(w.http.get(`/v1/tickets/${toTicketId}`), w.agent(w.bob)).expect(200)).body as { origin: unknown; messages: Array<{ visibility: string; copiedFrom?: unknown }> };
    expect(moved.origin).toEqual({ kind: 'MOVE', number: 'AAA-1', ticketId: null });
    expect(moved.messages.filter((message) => message.copiedFrom !== undefined).map((message) => message.copiedFrom)).toEqual([{ number: 'AAA-1', ticketId: null, messageId: null }]);

    const historyOf = async (ticketId: string, who: ReturnType<typeof w.agent>) => (await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), who).expect(200)).body as { items: Array<Record<string, unknown>>; ticketNumbers: unknown[] };
    const before = await historyOf(fromTicketId, w.agent(w.ada));
    expect(before.items).toContainEqual(expect.objectContaining({ type: 'TICKET_MOVED_TO_PRODUCT', toTicketId, toProductId: w.productB }));
    expect(before.ticketNumbers).toContainEqual({ ticketId: toTicketId, number: 'BBB-1' });
    const after = await historyOf(toTicketId, w.agent(w.bob));
    expect(after.items).toContainEqual(expect.objectContaining({ type: 'TICKET_MOVED_FROM_PRODUCT', fromTicketId, fromProductId: w.productA }));
    expect(after.ticketNumbers).toContainEqual({ ticketId: fromTicketId, number: 'AAA-1' });

    // Golden rule 2: the customer's view of the origin says nothing of the move nor of the ticket it became.
    const customerView = JSON.stringify((await w.as(w.http.get(`/v1/tickets/${fromTicketId}`), await w.customer()).expect(200)).body);
    expect(customerView).not.toMatch(/movedTo|copiedFrom|origin|BBB-1/);
  });

  it('moves a ticket that entered through a product group only to a current member of that group: 409 PRODUCT_NOT_IN_TICKET_GROUP otherwise, writing nothing (ADR-0116 §13)', async () => {
    const ticketId = await openTicket();
    await enterThroughGroup(ticketId, [w.productA]);
    const before = await w.stored(ticketId);
    const res = await move(ticketId, toB()).expect(409);
    expect(refused(res, w.productB, GROUP)).toMatchObject({ code: 'PRODUCT_NOT_IN_TICKET_GROUP' });
    expect(await w.stored(ticketId)).toEqual(before);
    expect(await w.count('tickets', { 'origin.kind': 'MOVE' })).toBe(0);

    await w.connection.collection('product_groups').updateOne({ _id: toBinary(GROUP) }, { $push: { members: toBinary(w.productB) } as never });
    const { toTicketId } = ticketMovedToProductSchema.parse((await move(ticketId, toB()).expect(200)).body);
    expect(await w.stored(toTicketId)).toMatchObject({ productId: toBinary(w.productB), groupId: toBinary(GROUP), aliasId: toBinary(ALIAS), aliasLabel: 'Facturación' });
  });

  it('records ids only: the reason, the bodies and the numbers are in no event and no audit entry', async () => {
    const ticketId = await openTicket();
    await move(ticketId, toB({ noteIds: [await addNote(ticketId)] })).expect(200);
    await w.dispatcher.drain();
    const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
    for (const secret of [SECRET_REASON, SECRET_NOTE, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, 'AAA-1', 'BBB-1']) expect(everything, secret).not.toContain(secret);
    expect(await w.count('outbox', { type: 'ticketing.ticket-moved-to-product' })).toBe(1);
  });
});
