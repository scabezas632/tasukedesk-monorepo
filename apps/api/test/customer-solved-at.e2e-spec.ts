import { customerTicketListSchema, customerTicketViewSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { TransitionTicket } from '../src/ticketing/application/transition-ticket.js';
import { SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/** ADR-0107 §15, through the real app: the customer reads when their ticket was solved («Resuelta el 24 oct»), in its view and in their list, only while it is SOLVED. */
describe('tickets through the app: the customer reads when their ticket was solved (solvedAt)', () => {
  const w = ticketingWorld();

  const catalogOf = async () => (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
  const adaActor = async (): Promise<ActorRef> => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) });
  const openAsCustomer = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const viewOf = async (ticketId: string) => customerTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200)).body);
  const listItemOf = async (ticketId: string) => customerTicketListSchema.parse((await w.as(w.http.get('/v1/me/tickets'), await w.customer()).expect(200)).body).items.find((item) => item.id === ticketId);
  /** Moves the ticket through the status with the REOPEN role into the first SOLVED status, as an agent of its help desk. */
  const solve = async (ticketId: string): Promise<void> => {
    const catalog = await catalogOf();
    const actor = await adaActor();
    for (const status of [catalog.statuses.find((s) => s.syncRole === 'REOPEN'), catalog.statuses.find((s) => s.category === 'SOLVED')]) {
      expectOk(await w.app.get(TransitionTicket).execute({ actor, ticketId, toStatusId: status?.id as string }));
    }
  };

  it('sends no solvedAt while the ticket is not solved', async () => {
    const ticketId = await openAsCustomer();
    expect(await viewOf(ticketId)).not.toHaveProperty('solvedAt');
    expect(await listItemOf(ticketId)).not.toHaveProperty('solvedAt');
  });

  it('sends the instant the ticket entered SOLVED, in its view and in the list, and drops it when the customer reopens it', async () => {
    const ticketId = await openAsCustomer();
    await solve(ticketId);
    const stored = (await w.stored(ticketId))?.['solvedAt'];
    expect(stored).toBeInstanceOf(Date);
    const view = await viewOf(ticketId);
    expect(view).toMatchObject({ statusCategory: 'SOLVED', solvedAt: (stored as Date).toISOString() });
    expect(await listItemOf(ticketId)).toMatchObject({ statusCategory: 'SOLVED', solvedAt: (stored as Date).toISOString() });

    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'It happened again' }).expect(201);
    const reopened = await viewOf(ticketId);
    expect(reopened.statusCategory).toBe('OPEN');
    expect(reopened).not.toHaveProperty('solvedAt');
    expect(await listItemOf(ticketId)).not.toHaveProperty('solvedAt');
  });
});
