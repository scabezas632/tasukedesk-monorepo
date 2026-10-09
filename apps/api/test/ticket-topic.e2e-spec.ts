import { describe, expect, it } from 'vitest';
import { AddTopic } from '../src/products/application/add-topic.js';
import { ArchiveTopic } from '../src/products/application/archive-topic.js';
import { MoveTopic } from '../src/products/application/move-topic.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { DiscardTicket } from '../src/ticketing/application/discard-ticket.js';
import { expectOk } from './support/result.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_TOPIC_NAME = 'Secret topic name';

/**
 * Changing the topic of a ticket through the real app (ADR-0042, docs/04 `ChangeTicketTopic`): the members of the owner team put any topic of the product's tree on it, a root or a
 * subtopic, or take it out. The event and the audit trail carry the ticket, its product and the two topics by id, never a name.
 */
describe('tickets through the app: changing the topic', () => {
  const w = ticketingWorld();

  const adminOf = (productId: string): ActorRef => ({ type: 'AGENT', agentId: w.ada, platformAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] });
  const addTopic = async (name: string, parentTopicId: string | null = null, productId = w.productA): Promise<string> =>
    expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(productId), productId, name, parentTopicId })).topicId;
  const open = async (): Promise<string> => {
    const res = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201);
    w.clock.advance({ minutes: 1 });
    return (res.body as { id: string }).id;
  };
  const setTopic = (who: Headers, ticketId: string, body: unknown) => w.as(w.http.put(`/v1/tickets/${ticketId}/topic`), who).send(body as object);
  const view = async (ticketId: string, who: Headers = w.agent(w.ada)) => (await w.as(w.http.get(`/v1/tickets/${ticketId}`), who).expect(200)).body as Record<string, unknown>;

  it('lets a member of the owner team put a root or a subtopic on the ticket and take it out: 204, and the ticket says so', async () => {
    const mobile = await addTopic('Aplicación Mobile');
    const login = await addTopic('Problema de Login', mobile);
    const ticketId = await open();
    await setTopic(w.agent(w.ada), ticketId, { topicId: mobile }).expect(204);
    expect(await view(ticketId)).toMatchObject({ topicId: mobile });
    await setTopic(w.agent(w.ada), ticketId, { topicId: login.toUpperCase() }).expect(204);
    expect(await w.stored(ticketId)).toMatchObject({ topicId: toBinary(login) });
    await setTopic(w.agent(w.ada), ticketId, { topicId: null }).expect(204);
    expect(await view(ticketId)).toMatchObject({ topicId: null });
  });

  it('keeps the topic of a ticket when the topic moves in the tree: ids never change', async () => {
    const [mobile, web] = [await addTopic('Aplicación Mobile'), await addTopic('Portal Web')];
    const login = await addTopic('Problema de Login', mobile);
    const ticketId = await open();
    await setTopic(w.agent(w.ada), ticketId, { topicId: login }).expect(204);
    expectOk(await w.app.get(MoveTopic).execute({ actor: adminOf(w.productA), topicId: login, parentTopicId: web }));
    expect(await view(ticketId)).toMatchObject({ topicId: login });
  });

  it('records ticket-topic-changed once per change and the audit trail keeps the ticket, its product and the two topics by id, and no name', async () => {
    const [first, second] = [await addTopic(SECRET_TOPIC_NAME), await addTopic('Otro')];
    const ticketId = await open();
    await setTopic(w.agent(w.ada), ticketId, { topicId: first }).expect(204);
    await setTopic(w.agent(w.ada), ticketId, { topicId: first }).expect(204); // the same one: nothing more
    await setTopic(w.agent(w.ada), ticketId, { topicId: second }).expect(204);
    await w.dispatcher.drain();
    const trail = (await w.audit.listByAggregate('Ticket', ticketId)).filter((e) => e.eventType === 'ticketing.ticket-topic-changed');
    expect(trail.map((e) => [e.facts, e.actor])).toEqual([
      [{ ticketId, productId: w.productA, from: null, to: first }, { type: 'AGENT', id: w.ada }],
      [{ ticketId, productId: w.productA, from: first, to: second }, { type: 'AGENT', id: w.ada }],
    ]);
    const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
    for (const secret of [SECRET_BODY, SECRET_EMAIL, SECRET_NAME, SECRET_TOPIC_NAME]) expect(everything, secret).not.toContain(secret);
  });

  it('answers 422 TOPIC_NOT_AVAILABLE for an archived topic, one of another product and an unknown one, changing nothing', async () => {
    const archived = await addTopic('Viejo');
    expectOk(await w.app.get(ArchiveTopic).execute({ actor: adminOf(w.productA), topicId: archived }));
    const foreign = await addTopic('Ajeno', null, w.productB);
    const ticketId = await open();
    for (const topicId of [archived, foreign, UNKNOWN]) {
      expect(w.problem(await setTopic(w.agent(w.ada), ticketId, { topicId }).expect(422)).code).toBe('TOPIC_NOT_AVAILABLE');
    }
    expect(await view(ticketId)).toMatchObject({ topicId: null });
  });

  it('refuses a supervisor outside the owner team (403 TOPIC_CHANGE_NOT_ALLOWED), who sees the ticket but does not classify it', async () => {
    const topicId = await addTopic('Facturación');
    const ticketId = await open();
    expect(w.problem(await setTopic(w.agent(w.sam), ticketId, { topicId }).expect(403)).code).toBe('TOPIC_CHANGE_NOT_ALLOWED');
    expect(await view(ticketId)).toMatchObject({ topicId: null });
  });

  it('answers 404 to whoever does not see the ticket, 401 to a customer or an API key', async () => {
    const topicId = await addTopic('Facturación');
    const ticketId = await open();
    await setTopic(w.agent(w.bob), ticketId, { topicId }).expect(404);
    await setTopic(await w.customer(), ticketId, { topicId }).expect(401);
    await setTopic(w.service(w.serviceKeyA), ticketId, { topicId }).expect(401);
    expect(await view(ticketId)).toMatchObject({ topicId: null });
  });

  it('answers 422 VALIDATION_FAILED to no topic, a name and anything next to it', async () => {
    const ticketId = await open();
    for (const body of [{}, { topicId: 'Facturación' }, { topicId: UNKNOWN, productId: w.productA }]) {
      expect(w.problem(await setTopic(w.agent(w.ada), ticketId, body).expect(422)).code).toBe('VALIDATION_FAILED');
    }
  });

  it('answers 409 TICKET_NOT_MODIFIABLE for a discarded ticket, as for its priority', async () => {
    const topicId = await addTopic('Facturación');
    const ticketId = await open();
    const ada: ActorRef = { type: 'AGENT', agentId: w.ada, platformAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) };
    await w.app.get(DiscardTicket).execute({ actor: ada, ticketId, reason: 'SPAM' });
    expect(w.problem(await setTopic(w.agent(w.ada), ticketId, { topicId }).expect(409)).code).toBe('TICKET_NOT_MODIFIABLE');
  });
});
