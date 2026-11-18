import { agentTicketViewSchema, customerAliasListSchema, customerTicketViewSchema, timeInStatusMetricsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { AddTopic } from '../src/products/application/add-topic.js';
import { ArchiveTopic } from '../src/products/application/archive-topic.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, adminOf, SECRET_BODY, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';

const idOf = (value: unknown): string | null => (value === null || value === undefined ? null : fromBinary(value as never));

/**
 * ADR-0116 §8, §9: a customer of a group's widget reads the aliases the group offers (`GET /v1/me/aliases`) and opens a ticket through one (`POST /v1/tickets` with
 * `aliasId`): the product and the level-1 topic come from the alias, never from the key, and the ticket keeps the group, the alias and its label.
 */
describe('opening a ticket through an alias of a product group (ADR-0116 §8, §9)', () => {
  const w = ticketingWorld();
  const topic = async (productId: string, name: string, parentTopicId: string): Promise<string> =>
    expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(productId), productId, name, parentTopicId })).topicId;

  it('lists the offered aliases in order, each with its id, its label and the active topics under it, never the product', async () => {
    const group = await w.group();
    const billing = await w.groupAlias(group, w.productB, 'Facturación', 'Pagos y facturas');
    const anomaly = await w.groupAlias(group, w.productA, 'Anomalía en el sistema');
    const reports = await topic(w.productA, 'Reportes', anomaly.topicId);
    const res = await w.as(w.http.get('/v1/me/aliases'), await w.groupCustomer(group)).expect(200);
    expect(customerAliasListSchema.parse(res.body)).toEqual(res.body);
    expect(res.body).toEqual({
      items: [
        { id: billing.aliasId, label: 'Pagos y facturas', topics: [{ id: billing.topicId, name: 'Facturación', parentTopicId: null, depth: 1 }] },
        {
          id: anomaly.aliasId,
          label: 'Anomalía en el sistema',
          topics: [
            { id: anomaly.topicId, name: 'Anomalía en el sistema', parentTopicId: null, depth: 1 },
            { id: reports, name: 'Reportes', parentTopicId: anomaly.topicId, depth: 2 },
          ],
        },
      ],
    });
    for (const productId of [w.productA, w.productB]) expect(JSON.stringify(res.body)).not.toContain(productId);
  });

  it('answers the aliases only to a group\'s customer: a product\'s widget and no credentials get the generic 401', async () => {
    const product = await w.as(w.http.get('/v1/me/aliases'), await w.customer()).expect(401);
    expect(w.problem(product).code).toBe('CUSTOMER_AUTHENTICATION_FAILED');
    await w.http.get('/v1/me/aliases').expect(401);
  });

  it('opens the ticket in the product of the alias, on a topic of its subtree, keeping the group, the alias and its label', async () => {
    const group = await w.group();
    const { aliasId, topicId } = await w.groupAlias(group, w.productB, 'Facturación', 'Pagos y facturas');
    const duplicated = await topic(w.productB, 'Cobro duplicado', topicId);
    const res = await w.as(w.http.post('/v1/tickets'), await w.groupCustomer(group)).send({ body: SECRET_BODY, aliasId, topicId: duplicated }).expect(201);
    expect(res.body).toMatchObject({ number: 'BBB-1' });
    const stored = await w.stored((res.body as { id: string }).id);
    expect([idOf(stored?.['productId']), idOf(stored?.['topicId']), stored?.['source']]).toEqual([w.productB, duplicated, 'WEB']);
    expect([idOf(stored?.['groupId']), idOf(stored?.['aliasId']), stored?.['aliasLabel']]).toEqual([group, aliasId, 'Pagos y facturas']);
  });

  // ADR-0116 §8: the agent's detail carries the group (recorded, not shown) and the alias label; the customer's view neither, and a ticket of no group has null.
  it('shows the agent the group and the alias label a ticket entered with, null for a ticket of no group, and the customer neither', async () => {
    const group = await w.group();
    const { aliasId } = await w.groupAlias(group, w.productA, 'Anomalía en el sistema', 'Algo no funciona');
    const customer = await w.groupCustomer(group);
    const opened = await w.as(w.http.post('/v1/tickets'), customer).send({ body: SECRET_BODY, aliasId }).expect(201);
    const plain = await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201);
    const read = async (ticketId: string) => agentTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body);
    expect(await read((opened.body as { id: string }).id)).toMatchObject({ groupId: group, aliasLabel: 'Algo no funciona' });
    expect(await read((plain.body as { id: string }).id)).toMatchObject({ groupId: null, aliasLabel: null });
    const mine = (await w.as(w.http.get(`/v1/tickets/${(opened.body as { id: string }).id}`), customer).expect(200)).body as Record<string, unknown>;
    expect(customerTicketViewSchema.parse(mine)).toEqual(mine);
    expect(Object.keys(mine)).not.toContain('groupId');
  });

  it('refuses a topic outside the alias\'s subtree (422 TOPIC_NOT_AVAILABLE) and an alias the group does not offer (422 ALIAS_NOT_AVAILABLE), writing nothing', async () => {
    const group = await w.group();
    const other = await w.group();
    const { aliasId } = await w.groupAlias(group, w.productA, 'Anomalía en el sistema');
    const elsewhere = await w.groupAlias(group, w.productA, 'Capacitación');
    const foreign = await w.groupAlias(other, w.productA, 'Academia');
    const send = async (body: Record<string, unknown>, status: number) => w.problem(await w.as(w.http.post('/v1/tickets'), await w.groupCustomer(group)).send({ body: SECRET_BODY, ...body }).expect(status)).code;

    expect(await send({ aliasId, topicId: elsewhere.topicId }, 422)).toBe('TOPIC_NOT_AVAILABLE');
    expect(await send({ aliasId: foreign.aliasId }, 422)).toBe('ALIAS_NOT_AVAILABLE');
    expect(await send({ aliasId: UNKNOWN }, 422)).toBe('ALIAS_NOT_AVAILABLE');
    expectOk(await w.app.get(ArchiveTopic).execute({ actor: adminOf(w.productA), topicId: elsewhere.topicId }));
    expect(await send({ aliasId: elsewhere.aliasId }, 422)).toBe('ALIAS_NOT_AVAILABLE'); // kept by the group, not offered (§10)
    expect(await send({}, 422)).toBe('INVALID_TICKET_DATA'); // the alias names the product: required
    expect(await w.count('tickets')).toBe(0);
  });

  it('refuses an alias sent through a product\'s widget or with an API key: 422 ALIAS_NOT_AVAILABLE', async () => {
    const group = await w.group();
    const { aliasId } = await w.groupAlias(group, w.productA, 'Anomalía en el sistema');
    const viaProduct = await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, aliasId }).expect(422);
    expect(w.problem(viaProduct).code).toBe('ALIAS_NOT_AVAILABLE');
    const viaKey = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, aliasId, requester: { email: 'someone@acme.example.com' } }).expect(422);
    expect(w.problem(viaKey).code).toBe('ALIAS_NOT_AVAILABLE');
    expect(await w.count('tickets')).toBe(0);
  });

  // ADR-0116 §15 end to end: the ticket-opened event carries the group and the alias, the live projection keeps them, and the product's report filters by them.
  it('counts a ticket opened through an alias in the time-in-status report filtered by its group and its alias, through the live projection', async () => {
    const { agentId: pia } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Pia Productadmin' }));
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: pia, productId: w.productA, role: 'PRODUCT_ADMIN' }));
    const group = await w.group();
    const { aliasId } = await w.groupAlias(group, w.productA, 'Anomalía en el sistema');
    const other = await w.groupAlias(group, w.productA, 'Capacitación');
    await w.as(w.http.post('/v1/tickets'), await w.groupCustomer(group)).send({ body: SECRET_BODY, aliasId }).expect(201);
    await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201); // entered through no group
    w.clock.advance({ minutes: 60 });
    await w.dispatcher.drain();

    const token = (await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(pia, TEST_TENANT_ID)).accessToken;
    const now = w.clock.now();
    const period = `from=${new Date(now.getTime() - 86_400_000).toISOString()}&to=${new Date(now.getTime() + 86_400_000).toISOString()}`;
    const tickets = async (filter: string): Promise<number> => {
      const res = await w.as(w.http.get(`/v1/products/${w.productA}/time-in-status-metrics?${period}${filter}`), { Authorization: `Bearer ${token}` }).expect(200);
      return timeInStatusMetricsSchema.parse(res.body).categories.find((c) => c.category === 'NEW')?.ticketCount ?? 0;
    };
    expect(await tickets('')).toBe(2);
    expect(await tickets(`&groupId=${group}`)).toBe(1);
    expect(await tickets(`&aliasId=${aliasId}`)).toBe(1);
    expect(await tickets(`&aliasId=${other.aliasId}`)).toBe(0);
  });
});
