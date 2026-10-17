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
import { TEST_TENANT_ID } from './support/tenant.js';

const SECRET_TOPIC_NAME = 'Secret topic name';

/**
 * Changing the topic of a ticket through the real app (ADR-0042, docs/04 `ChangeTicketTopic`): the members of the owner team put any topic of the product's tree on it, a root or a
 * subtopic, or take it out. The event and the audit trail carry the ticket, its product and the two topics by id, never a name.
 */
describe('tickets through the app: changing the topic', () => {
  const w = ticketingWorld();

  const adminOf = (productId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] });
  const addTopic = async (name: string, parentTopicId: string | null = null, productId = w.productA): Promise<string> =>
    expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(productId), productId, name, parentTopicId })).topicId;
  const open = async (): Promise<string> => {
    const res = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201);
    w.clock.advance({ minutes: 1 });
    return (res.body as { id: string }).id;
  };
  const setTopic = (who: Headers, ticketId: string, body: unknown) => w.as(w.http.put(`/v1/tickets/${ticketId}/topic`), who).send(body as object);
  const view = async (ticketId: string, who: Headers = w.agent(w.ada)) => (await w.as(w.http.get(`/v1/tickets/${ticketId}`), who).expect(200)).body as Record<string, unknown>;

  it('lets a member of the owner team put a root or a subtopic on the ticket: 204, and the ticket says so', async () => {
    const mobile = await addTopic('Aplicación Mobile');
    const login = await addTopic('Problema de Login', mobile);
    const ticketId = await open();
    await setTopic(w.agent(w.ada), ticketId, { topicId: mobile }).expect(204);
    expect(await view(ticketId)).toMatchObject({ topicId: mobile });
    await setTopic(w.agent(w.ada), ticketId, { topicId: login.toUpperCase() }).expect(204);
    expect(await w.stored(ticketId)).toMatchObject({ topicId: toBinary(login) });
  });

  // Product decision (2026-10-09): a ticket may open without a topic, but a change never takes it out.
  it('answers 422 VALIDATION_FAILED to null, keeping the topic', async () => {
    const topicId = await addTopic('Facturación');
    const ticketId = await open();
    await setTopic(w.agent(w.ada), ticketId, { topicId }).expect(204);
    expect(w.problem(await setTopic(w.agent(w.ada), ticketId, { topicId: null }).expect(422)).code).toBe('VALIDATION_FAILED');
    expect(await view(ticketId)).toMatchObject({ topicId });
  });

  // Review R3: the state of the ticket and the no-op come before the availability of the topic.
  it('answers 204 and writes nothing for the topic the ticket already has, even when that topic was archived meanwhile', async () => {
    const topicId = await addTopic('Viejo');
    const ticketId = await open();
    await setTopic(w.agent(w.ada), ticketId, { topicId }).expect(204);
    expectOk(await w.app.get(ArchiveTopic).execute({ actor: adminOf(w.productA), topicId }));
    const outbox = await w.count('outbox');
    await setTopic(w.agent(w.ada), ticketId, { topicId }).expect(204);
    expect(await w.count('outbox')).toBe(outbox);
    expect(await view(ticketId)).toMatchObject({ topicId });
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

  // ADR-0062 §2: every agent with a role in the product classifies the ticket, whatever their team.
  it('lets a supervisor outside the owner team and an agent of another team of the product change it', async () => {
    const [billing, login] = [await addTopic('Facturación'), await addTopic('Login')];
    const ticketId = await open();
    await setTopic(w.agent(w.sam), ticketId, { topicId: billing }).expect(204);
    expect(await view(ticketId)).toMatchObject({ topicId: billing });
    await setTopic(w.agent(w.grace), ticketId, { topicId: login }).expect(204);
    expect(await view(ticketId)).toMatchObject({ topicId: login });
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

  it('answers 409 TICKET_NOT_MODIFIABLE for a discarded ticket, as for its priority, even with a topic that is not available', async () => {
    const topicId = await addTopic('Facturación');
    const ticketId = await open();
    const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) };
    await w.app.get(DiscardTicket).execute({ actor: ada, ticketId, reason: 'SPAM' });
    expect(w.problem(await setTopic(w.agent(w.ada), ticketId, { topicId }).expect(409)).code).toBe('TICKET_NOT_MODIFIABLE');
    expect(w.problem(await setTopic(w.agent(w.ada), ticketId, { topicId: UNKNOWN }).expect(409)).code).toBe('TICKET_NOT_MODIFIABLE');
  });

  // ADR-0042: the list of tickets filters by a topic with its subtopics; without `topicScope` the filter keeps its meaning (only that topic).
  describe('listing by a topic with its subtopics (topicScope=subtree)', () => {
    const idsOf = async (query: string): Promise<string[]> => ((await w.as(w.http.get(`/v1/tickets${query}`), w.agent(w.ada)).expect(200)).body as { items: Array<{ id: string }> }).items.map((i) => i.id);
    const openWith = async (topicId: string | null): Promise<string> => {
      const ticketId = await open();
      if (topicId !== null) await setTopic(w.agent(w.ada), ticketId, { topicId }).expect(204);
      return ticketId;
    };

    it('lists the tickets of the topic and of every topic under it, archived subtopics included, and only the topic without the scope', async () => {
      const [mobile, web] = [await addTopic('Aplicación Mobile'), await addTopic('Portal Web')];
      const login = await addTopic('Problema de Login', mobile);
      const android = await addTopic('Android', login);
      const [onMobile, onLogin, onAndroid] = [await openWith(mobile), await openWith(login), await openWith(android)];
      await openWith(web);
      await openWith(null);
      expectOk(await w.app.get(ArchiveTopic).execute({ actor: adminOf(w.productA), topicId: android }));
      expect(new Set(await idsOf(`?topicId=${mobile}&topicScope=subtree`))).toEqual(new Set([onMobile, onLogin, onAndroid]));
      expect(new Set(await idsOf(`?topicId=${login.toUpperCase()}&topicScope=subtree`))).toEqual(new Set([onLogin, onAndroid]));
      expect(await idsOf(`?topicId=${mobile}`)).toEqual([onMobile]);
      expect(await idsOf(`?topicId=${mobile}&topicScope=topic`)).toEqual([onMobile]);
      expect(await idsOf(`?topicId=${UNKNOWN}&topicScope=subtree`)).toEqual([]);
    });

    it('follows the tree as it is now: a moved subtopic counts under its new parent', async () => {
      const [mobile, web] = [await addTopic('Aplicación Mobile'), await addTopic('Portal Web')];
      const login = await addTopic('Problema de Login', mobile);
      const onLogin = await openWith(login);
      expectOk(await w.app.get(MoveTopic).execute({ actor: adminOf(w.productA), topicId: login, parentTopicId: web }));
      expect(await idsOf(`?topicId=${web}&topicScope=subtree`)).toEqual([onLogin]);
      expect(await idsOf(`?topicId=${mobile}&topicScope=subtree`)).toEqual([]);
    });

    it('answers 422 to a topic scope without a topic (INVALID_TICKET_QUERY) and to a scope that does not exist (VALIDATION_FAILED)', async () => {
      const res = await w.as(w.http.get('/v1/tickets?topicScope=subtree'), w.agent(w.ada)).expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_TICKET_QUERY', detail: expect.stringContaining('topicScope') });
      expect(w.problem(await w.as(w.http.get(`/v1/tickets?topicId=${UNKNOWN}&topicScope=children`), w.agent(w.ada)).expect(422)).code).toBe('VALIDATION_FAILED');
    });
  });
});
