import { agentTicketViewSchema, ticketActivityPageSchema, ticketTagsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { AddTag, ArchiveTag } from '../src/products/application/tag-catalog-administration.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { DiscardTicket } from '../src/ticketing/application/discard-ticket.js';
import { expectOk } from './support/result.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const SECRET_TAG_NAME = 'Secret tag name';

/**
 * Changing the tags of a ticket through the real app (ADR-0091 §2, §6-§8, docs/04 `ChangeTicketTags`): every agent of the product adds active tags of its catalog and removes any,
 * on a CLOSED or discarded ticket too. The event, the audit trail and the history carry ids, never a name, and the customer reads nothing of the tags.
 */
describe('tickets through the app: changing the tags', () => {
  const w = ticketingWorld();

  const adminOf = (productId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] });
  const addTag = async (name: string, productId = w.productA): Promise<string> => expectOk(await w.app.get(AddTag).execute({ actor: adminOf(productId), productId, name })).tagId;
  const archive = async (tagId: string): Promise<void> => expectOk(await w.app.get(ArchiveTag).execute({ actor: adminOf(w.productA), tagId }));
  const open = async (who?: Headers): Promise<string> => {
    const res = who === undefined
      ? await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201)
      : await w.as(w.http.post('/v1/tickets'), who).send({ body: SECRET_BODY }).expect(201);
    w.clock.advance({ minutes: 1 });
    return (res.body as { id: string }).id;
  };
  const tag = (who: Headers, ticketId: string, body: unknown) => w.as(w.http.post(`/v1/tickets/${ticketId}/tags`), who).send(body as object);
  const view = async (ticketId: string, who: Headers = w.agent(w.ada)) => (await w.as(w.http.get(`/v1/tickets/${ticketId}`), who).expect(200)).body as Record<string, unknown>;

  it('lets an agent of the owner team add and remove tags: 200 with the tags the ticket has, which the ticket says too', async () => {
    const [churn, migration] = [await addTag('Riesgo de churn'), await addTag('Cliente en migración')];
    const ticketId = await open();
    const added = await tag(w.agent(w.ada), ticketId, { add: [churn, migration.toUpperCase()], remove: [] }).expect(200);
    expect(ticketTagsSchema.parse(added.body)).toEqual({ tagIds: [churn, migration] });
    expect(agentTicketViewSchema.parse(await view(ticketId)).tagIds).toEqual([churn, migration]);
    expect((await tag(w.agent(w.ada), ticketId, { add: [], remove: [churn] }).expect(200)).body).toEqual({ tagIds: [migration] });
    expect(await w.stored(ticketId)).toMatchObject({ tagIds: [toBinary(migration)] });
  });

  // ADR-0091 §2: a change, never the whole set, so that two agents tagging at once never undo each other.
  it('keeps what another agent added in between: each change adds and removes only its own tags', async () => {
    const [churn, migration, sales] = [await addTag('Churn'), await addTag('Migración'), await addTag('Ventas')];
    const ticketId = await open();
    await tag(w.agent(w.ada), ticketId, { add: [churn], remove: [] }).expect(200);
    await tag(w.agent(w.sam), ticketId, { add: [migration], remove: [] }).expect(200);
    expect((await tag(w.agent(w.ada), ticketId, { add: [sales], remove: [churn] }).expect(200)).body).toEqual({ tagIds: [migration, sales] });
  });

  it('records ticket-tags-changed once per real change; the audit trail and the history keep ids and the actor, and nothing anywhere names the tag', async () => {
    const [secret, other] = [await addTag(SECRET_TAG_NAME), await addTag('Otra')];
    const ticketId = await open();
    await tag(w.agent(w.ada), ticketId, { add: [secret], remove: [] }).expect(200);
    await tag(w.agent(w.ada), ticketId, { add: [secret], remove: [] }).expect(200); // it has it: nothing more
    await tag(w.agent(w.sam), ticketId, { add: [other], remove: [secret] }).expect(200);
    await w.dispatcher.drain();
    const events = await w.connection.collection('outbox').find({ type: 'ticketing.ticket-tags-changed' }).toArray();
    expect(events.map((e): unknown => e.payload)).toEqual([
      { ticketId, productId: w.productA, added: [secret], removed: [] },
      { ticketId, productId: w.productA, added: [other], removed: [secret] },
    ]);
    const trail = (await w.audit.listByAggregate('Ticket', ticketId)).filter((e) => e.eventType === 'ticketing.ticket-tags-changed');
    expect(trail.map((e) => [e.facts, e.actor])).toEqual([
      [{ ticketId, productId: w.productA }, { type: 'AGENT', id: w.ada }],
      [{ ticketId, productId: w.productA }, { type: 'AGENT', id: w.sam }],
    ]);
    const history = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body);
    expect(history.items.filter((item) => item.type === 'TAGS_CHANGED').map((item) => [item.actor, item])).toEqual([
      [{ type: 'AGENT', id: w.sam }, expect.objectContaining({ addedTagIds: [other], removedTagIds: [secret] })],
      [{ type: 'AGENT', id: w.ada }, expect.objectContaining({ addedTagIds: [secret], removedTagIds: [] })],
    ]);
    const everything = JSON.stringify([
      await w.connection.collection('outbox').find({}).toArray(),
      await w.connection.collection('audit_entries').find({}).toArray(),
      await w.connection.collection('ticket_activity').find({}).toArray(),
      history,
    ]);
    for (const secretText of [SECRET_BODY, SECRET_EMAIL, SECRET_NAME, SECRET_TAG_NAME]) expect(everything, secretText).not.toContain(secretText);
  });

  it('answers 422 TAG_NOT_AVAILABLE to add an archived tag, one of another product or an unknown one, changing nothing; removing an archived one is fine', async () => {
    const [kept, archived, neverUsed] = [await addTag('Vigente'), await addTag('Vieja'), await addTag('Retirada')];
    const foreign = await addTag('Ajena', w.productB);
    const ticketId = await open();
    await tag(w.agent(w.ada), ticketId, { add: [archived], remove: [] }).expect(200);
    await archive(archived);
    await archive(neverUsed);
    for (const tagId of [neverUsed, foreign, UNKNOWN]) {
      expect(w.problem(await tag(w.agent(w.ada), ticketId, { add: [kept, tagId], remove: [archived] }).expect(422)).code).toBe('TAG_NOT_AVAILABLE');
    }
    expect(agentTicketViewSchema.parse(await view(ticketId)).tagIds).toEqual([archived]);
    expect((await tag(w.agent(w.ada), ticketId, { add: [archived], remove: [] }).expect(200)).body).toEqual({ tagIds: [archived] }); // it has it, archived since: nothing to do
    expect((await tag(w.agent(w.ada), ticketId, { add: [], remove: [archived] }).expect(200)).body).toEqual({ tagIds: [] });
  });

  it('answers 422 TICKET_TAG_LIMIT_REACHED past 50 tags, and INVALID_TICKET_DATA for a tag both added and removed', async () => {
    const fifty: string[] = [];
    for (let i = 0; i < 51; i += 1) fifty.push(await addTag(`Etiqueta ${i}`));
    const extra = fifty.pop() as string;
    const ticketId = await open();
    await tag(w.agent(w.ada), ticketId, { add: fifty, remove: [] }).expect(200);
    expect(w.problem(await tag(w.agent(w.ada), ticketId, { add: [extra], remove: [] }).expect(422)).code).toBe('TICKET_TAG_LIMIT_REACHED');
    expect(w.problem(await tag(w.agent(w.ada), ticketId, { add: [extra], remove: [extra] }).expect(422)).code).toBe('INVALID_TICKET_DATA');
    expect(agentTicketViewSchema.parse(await view(ticketId)).tagIds).toHaveLength(50);
  });

  // ADR-0091 §2 (product decision, 2026-10-29): tagging is not work; a discarded ticket takes it, and stays discarded.
  it('tags a discarded ticket without restoring it or moving anything else of it', async () => {
    const churn = await addTag('Incidente resuelto');
    const ticketId = await open();
    const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) };
    expectOk(await w.app.get(DiscardTicket).execute({ actor: ada, ticketId, reason: 'SPAM' }));
    const before = await view(ticketId);
    await tag(w.agent(w.ada), ticketId, { add: [churn], remove: [] }).expect(200);
    expect(await view(ticketId)).toEqual({ ...before, tagIds: [churn] });
  });

  // ADR-0063 §2: the same readers who change the topic and the priority.
  it('lets a supervisor outside the owner team and an agent of another team of the product change them', async () => {
    const [churn, migration] = [await addTag('Churn'), await addTag('Migración')];
    const ticketId = await open();
    await tag(w.agent(w.sam), ticketId, { add: [churn], remove: [] }).expect(200);
    await tag(w.agent(w.grace), ticketId, { add: [migration], remove: [] }).expect(200);
    expect(agentTicketViewSchema.parse(await view(ticketId)).tagIds).toEqual([churn, migration]);
  });

  it('answers 404 to whoever does not see the ticket, 401 to a customer or an API key', async () => {
    const churn = await addTag('Churn');
    const ticketId = await open();
    await tag(w.agent(w.bob), ticketId, { add: [churn], remove: [] }).expect(404);
    await tag(await w.customer(), ticketId, { add: [churn], remove: [] }).expect(401);
    await tag(w.service(w.serviceKeyA), ticketId, { add: [churn], remove: [] }).expect(401);
    expect(agentTicketViewSchema.parse(await view(ticketId)).tagIds).toEqual([]);
  });

  it('answers 422 VALIDATION_FAILED to a body without both lists, a name, the whole set and anything next to it', async () => {
    const ticketId = await open();
    for (const body of [{}, { add: [UNKNOWN] }, { add: ['Riesgo de churn'], remove: [] }, { tagIds: [UNKNOWN] }, { add: [], remove: [], productId: w.productA }]) {
      expect(w.problem(await tag(w.agent(w.ada), ticketId, body).expect(422)).code).toBe('VALIDATION_FAILED');
    }
  });

  // ADR-0091 §6: tags are internal marks. The customer's view and list of their tickets never carry them.
  it('never shows the tags to the customer: not in their ticket nor in their list', async () => {
    const churn = await addTag(SECRET_TAG_NAME);
    const customer = await w.customer();
    const ticketId = await open(customer);
    await tag(w.agent(w.ada), ticketId, { add: [churn], remove: [] }).expect(200);
    const mine = await view(ticketId, customer);
    expect(mine).toMatchObject({ viewer: 'CONTACT', id: ticketId });
    const list = (await w.as(w.http.get('/v1/me/tickets'), customer).expect(200)).body as { items: Array<{ id: string }> };
    expect(list.items.map((item) => item.id)).toContain(ticketId);
    for (const read of [mine, list]) {
      expect(JSON.stringify(read)).not.toContain('tagIds');
      expect(JSON.stringify(read)).not.toContain(churn);
    }
  });
});
