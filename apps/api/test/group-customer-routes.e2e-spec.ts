import { describe, expect, it } from 'vitest';
import { expectOk } from './support/result.js';
import { admin, SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';
import { RemoveProductGroupMember } from '../src/products/application/product-group-members.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { TransitionTicket } from '../src/ticketing/application/transition-ticket.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * ADR-0116 §9: a customer of a product group's widget (the group's token and `group-key`) opens a ticket through an alias and, in «Mis consultas», lists, reads
 * and writes on their own tickets of every product that is a member of the group now, plus the ones that entered through the group even after their product left
 * it. They upload for the group, and `GET /v1/me` tells them the group of their token, never a product of it.
 */
describe('the customer routes for a customer of a product group (ADR-0116 §9)', () => {
  const w = ticketingWorld();
  type Row = { id: string; aliasLabel?: string };
  const listed = async (groupId: string): Promise<Row[]> => ((await w.as(w.http.get('/v1/me/tickets'), await w.groupCustomer(groupId)).expect(200)).body as { items: Row[] }).items;

  it('lists the ticket opened through an alias with the label the customer chose, and never its product', async () => {
    const group = await w.group();
    const { aliasId } = await w.groupAlias(group, w.productA, 'Anomalía en el sistema', 'Algo no funciona');
    const opened = await w.as(w.http.post('/v1/tickets'), await w.groupCustomer(group)).send({ body: SECRET_BODY, aliasId }).expect(201);
    const res = await w.as(w.http.get('/v1/me/tickets'), await w.groupCustomer(group)).expect(200);
    expect((res.body as { items: Row[] }).items).toEqual([expect.objectContaining({ id: (opened.body as { id: string }).id, aliasLabel: 'Algo no funciona' })]);
    expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${w.productA}|${group}|${aliasId}`));
  });

  it('reads and writes on the same contact\'s ticket of a member product, opened through the product\'s widget; another group sees nothing of it', async () => {
    const opened = await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201);
    const ticketId = (opened.body as { id: string }).id;
    const [group, other] = [await w.group(), await w.group()];
    await w.groupAlias(group, w.productA, 'Anomalía en el sistema');
    await w.groupAlias(other, w.productB, 'Facturación');
    const read = await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.groupCustomer(group)).expect(200);
    expect(read.body).toMatchObject({ viewer: 'CONTACT', id: ticketId });
    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.groupCustomer(group)).send({ body: 'Any news?' }).expect(201);
    expect((await listed(group)).map((row) => row.id)).toEqual([ticketId]);
    // A group without product A: nothing of the ticket, not even that it exists.
    await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.groupCustomer(other)).expect(404);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.groupCustomer(other)).send({ body: SECRET_BODY }).expect(404);
    expect(await listed(other)).toEqual([]);
    // Another customer of the same group: not theirs.
    await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.groupCustomer(group, { sub: 'user-8', email: 'other@acme.example.com' })).expect(404);
  });

  it('keeps the tickets that entered through the group once their product leaves it, and hides the others of that product', async () => {
    const group = await w.group();
    const { aliasId } = await w.groupAlias(group, w.productA, 'Anomalía en el sistema');
    const entered = ((await w.as(w.http.post('/v1/tickets'), await w.groupCustomer(group)).send({ body: SECRET_BODY, aliasId }).expect(201)).body as { id: string }).id;
    const elsewhere = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    expect((await listed(group)).map((row) => row.id).sort()).toEqual([entered, elsewhere].sort());
    expectOk(await w.app.get(RemoveProductGroupMember).execute({ actor: admin, groupId: group, productId: w.productA }));
    expect((await listed(group)).map((row) => row.id)).toEqual([entered]);
    await w.as(w.http.get(`/v1/tickets/${entered}`), await w.groupCustomer(group)).expect(200);
    await w.as(w.http.get(`/v1/tickets/${elsewhere}`), await w.groupCustomer(group)).expect(404);
  });

  /** Walks the ticket to CLOSED through the real transitions, as its help desk would: the status with the REOPEN role, SOLVED, CLOSED. */
  const close = async (ticketId: string): Promise<void> => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) };
    const path = [catalog.statuses.find((s) => s.syncRole === 'REOPEN'), catalog.statuses.find((s) => s.category === 'SOLVED'), catalog.statuses.find((s) => s.category === 'CLOSED')];
    for (const status of path) expectOk(await w.app.get(TransitionTicket).execute({ actor, ticketId, toStatusId: status?.id as string }));
  };

  it('keeps the follow-up of a CLOSED ticket that entered through the group visible to its customer once the product leaves the group', async () => {
    const group = await w.group();
    const { aliasId } = await w.groupAlias(group, w.productA, 'Anomalía en el sistema', 'Algo no funciona');
    const entered = ((await w.as(w.http.post('/v1/tickets'), await w.groupCustomer(group)).send({ body: SECRET_BODY, aliasId }).expect(201)).body as { id: string }).id;
    await close(entered);
    const written = await w.as(w.http.post(`/v1/tickets/${entered}/messages`), await w.groupCustomer(group)).send({ body: 'It broke again' }).expect(201);
    const followUp = (written.body as { ticketId: string }).ticketId;
    expect(followUp).not.toBe(entered);
    expect(await w.stored(followUp)).toMatchObject({ groupId: toBinary(group), aliasId: toBinary(aliasId), aliasLabel: 'Algo no funciona' });
    expectOk(await w.app.get(RemoveProductGroupMember).execute({ actor: admin, groupId: group, productId: w.productA }));
    await w.as(w.http.get(`/v1/tickets/${followUp}`), await w.groupCustomer(group)).expect(200);
    expect(await listed(group)).toEqual(expect.arrayContaining([expect.objectContaining({ id: followUp, aliasLabel: 'Algo no funciona' })]));
  });

  it('uploads a file for the group and sends it with the first message of a ticket opened through an alias', async () => {
    const group = await w.group();
    const { aliasId } = await w.groupAlias(group, w.productA, 'Anomalía en el sistema');
    const uploaded = await w.as(w.http.post('/v1/me/attachments'), await w.groupCustomer(group)).attach('file', Buffer.from('hello'), { filename: 'hello.txt', contentType: 'text/plain' }).expect(201);
    const attachmentId = (uploaded.body as { id: string }).id;
    // A product's widget does not take the group's upload: one answer for every file that is not the caller's.
    const viaProduct = await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, attachmentIds: [attachmentId] }).expect(409);
    expect(w.problem(viaProduct).code).toBe('ATTACHMENT_NOT_AVAILABLE');
    const opened = await w.as(w.http.post('/v1/tickets'), await w.groupCustomer(group)).send({ body: SECRET_BODY, aliasId, attachmentIds: [attachmentId] }).expect(201);
    expect(await w.count('attachments', { state: 'LINKED' })).toBe(1);
    expect((opened.body as { id: string }).id).toEqual(expect.any(String));
  });

  it('tells the customer of a group who they are and the group of their token on GET /v1/me, never a product', async () => {
    const group = await w.group();
    await w.groupAlias(group, w.productA, 'Anomalía en el sistema');
    const res = await w.as(w.http.get('/v1/me'), await w.groupCustomer(group)).expect(200);
    expect(res.body).toEqual({ kind: 'CONTACT', id: expect.any(String), displayName: expect.any(String), groupId: group });
    expect(JSON.stringify(res.body)).not.toContain(w.productA);
  });
});
