import { ticketBulkActionResultsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { expectOk } from './support/result.js';
import { admin, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const UNKNOWN = '00000000-0000-7000-8000-0000000000ff';

/**
 * `POST /v1/ticket-bulk-actions` through the real app (ADR-0084): one action on the selected tickets of one product, each through its single change, reported
 * ticket by ticket. Agents only.
 */
describe('tickets through the app: bulk actions', () => {
  const w = ticketingWorld();

  const open = async (service = w.serviceKeyA): Promise<string> => {
    const res = await w.as(w.http.post('/v1/tickets'), w.service(service)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201);
    w.clock.advance({ minutes: 1 });
    return (res.body as { id: string }).id;
  };
  const bulk = (who: Headers, body: unknown) => w.as(w.http.post('/v1/ticket-bulk-actions'), who).send(body as object);
  const resultsOf = (res: { body: unknown }) => ticketBulkActionResultsSchema.parse(res.body).results;
  const statusOf = async (key: 'IN_PROGRESS' | 'SOLVED') => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    return catalog.statuses.find((s) => (key === 'SOLVED' ? s.category === 'SOLVED' : s.category === 'OPEN' && s.syncRole === 'REOPEN'))?.id as string;
  };

  it('sets the priority of the selected tickets: 200 with each result in the order asked, one event per changed ticket, nothing for the others', async () => {
    const [first, second] = [await open(), await open()];
    await w.as(w.http.put(`/v1/tickets/${second}/priority`), w.agent(w.ada)).send({ priority: 'HIGH' }).expect(204);
    const ofB = await open(w.serviceKeyB);
    const before = await w.count('outbox', { type: 'ticketing.ticket-priority-changed' });
    const res = await bulk(w.agent(w.ada), { ticketIds: [second, ofB, first, UNKNOWN], action: { type: 'SET_PRIORITY', priority: 'HIGH' } }).expect(200);
    expect(resultsOf(res)).toEqual([
      { ticketId: second, outcome: 'UNCHANGED' },
      { ticketId: ofB, outcome: 'REFUSED', code: 'TICKET_NOT_FOUND' }, // another product's ticket: the same answer as an id that does not exist
      { ticketId: first, outcome: 'CHANGED' },
      { ticketId: UNKNOWN, outcome: 'REFUSED', code: 'TICKET_NOT_FOUND' },
    ]);
    expect(await w.count('outbox', { type: 'ticketing.ticket-priority-changed' })).toBe(before + 1);
    expect(await w.stored(ofB)).toMatchObject({ priority: 'NORMAL', version: 1 });
    for (const secret of [SECRET_BODY, SECRET_EMAIL, SECRET_NAME]) expect(JSON.stringify(res.body)).not.toContain(secret);
  });

  it('moves each ticket to the status of a category its workflow reaches by one edge, and names the refusals', async () => {
    const [fresh, working] = [await open(), await open()];
    await w.as(w.http.post(`/v1/tickets/${working}/transitions`), w.agent(w.ada)).send({ statusId: await statusOf('IN_PROGRESS') }).expect(200);
    const res = await bulk(w.agent(w.ada), { ticketIds: [fresh, working], action: { type: 'SET_STATUS_CATEGORY', category: 'SOLVED' } }).expect(200);
    expect(resultsOf(res)).toEqual([
      { ticketId: fresh, outcome: 'REFUSED', code: 'NO_TRANSITION_TO_CATEGORY' }, // the default flow does not lead from NEW to SOLVED
      { ticketId: working, outcome: 'CHANGED' },
    ]);
    expect(await w.stored(working)).toMatchObject({ statusCategory: 'SOLVED' });
    expect(resultsOf(await bulk(w.agent(w.ada), { ticketIds: [working], action: { type: 'SET_STATUS_CATEGORY', category: 'SOLVED' } }).expect(200))).toEqual([{ ticketId: working, outcome: 'UNCHANGED' }]);
  });

  it('relates the selected tickets with the main one, and assigns, discards and restores them as the single changes do', async () => {
    const [main, other] = [await open(), await open()];
    expect(resultsOf(await bulk(w.agent(w.ada), { ticketIds: [main, other], action: { type: 'RELATE', mainTicketId: main } }).expect(200)).map((r) => r.outcome)).toEqual(['CHANGED', 'CHANGED']);
    const related = (await w.as(w.http.get(`/v1/tickets/${main}/related-tickets`), w.agent(w.ada)).expect(200)).body as { items: Array<{ id: string }> };
    expect(related.items.map((item) => item.id)).toEqual([other]);
    expect(resultsOf(await bulk(w.agent(w.ada), { ticketIds: [main, other], action: { type: 'ASSIGN', agentId: w.ada } }).expect(200)).map((r) => r.outcome)).toEqual(['CHANGED', 'CHANGED']);
    expect(await w.stored(other)).toMatchObject({ assigneeId: expect.anything() });
    expect(resultsOf(await bulk(w.agent(w.ada), { ticketIds: [other], action: { type: 'DISCARD', reason: 'SPAM' } }).expect(200))).toEqual([{ ticketId: other, outcome: 'CHANGED' }]);
    expect(resultsOf(await bulk(w.agent(w.ada), { ticketIds: [other], action: { type: 'DISCARD', reason: 'AUTOMATED' } }).expect(200))).toEqual([{ ticketId: other, outcome: 'UNCHANGED' }]);
    expect(resultsOf(await bulk(w.agent(w.ada), { ticketIds: [other, main], action: { type: 'RESTORE' } }).expect(200))).toEqual([
      { ticketId: other, outcome: 'CHANGED' },
      { ticketId: main, outcome: 'UNCHANGED' }, // not discarded (product decision, 2026-10-23)
    ]);
    expect(resultsOf(await bulk(w.agent(w.ada), { ticketIds: [other], action: { type: 'RESTORE' } }).expect(200))).toEqual([{ ticketId: other, outcome: 'UNCHANGED' }]);
  });

  it('answers 422 TICKETS_OF_SEVERAL_PRODUCTS when the agent sees tickets of two products, changing none of them', async () => {
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: w.sam, productId: w.productB, role: 'SUPERVISOR' }));
    const [ofA, ofB] = [await open(), await open(w.serviceKeyB)];
    const problem = w.problem(await bulk(w.agent(w.sam), { ticketIds: [ofA, ofB], action: { type: 'SET_PRIORITY', priority: 'HIGH' } }).expect(422));
    expect(problem).toMatchObject({ code: 'TICKETS_OF_SEVERAL_PRODUCTS', field: 'ticketIds' });
    expect(JSON.stringify(problem)).not.toContain(ofB);
    expect(await w.stored(ofA)).toMatchObject({ priority: 'NORMAL', version: 1 });
  });

  it('answers 422 VALIDATION_FAILED for what does not depend on each ticket: none, more than 100, a repeat, a main ticket outside the selection, an unknown action', async () => {
    const ticketId = await open();
    const many = Array.from({ length: 101 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`);
    for (const body of [
      { ticketIds: [], action: { type: 'RESTORE' } },
      { ticketIds: many, action: { type: 'RESTORE' } },
      { ticketIds: [ticketId, ticketId.toUpperCase()], action: { type: 'RESTORE' } },
      { ticketIds: [ticketId], action: { type: 'RELATE', mainTicketId: UNKNOWN } },
      { ticketIds: [ticketId], action: { type: 'CLOSE_ALL' } },
    ]) {
      expect(w.problem(await bulk(w.agent(w.ada), body).expect(422)).code).toBe('VALIDATION_FAILED');
    }
    expect(await w.stored(ticketId)).toMatchObject({ version: 1 });
  });

  it('answers 401 to a customer and to an API key', async () => {
    const ticketId = await open();
    await bulk(await w.customer(), { ticketIds: [ticketId], action: { type: 'RESTORE' } }).expect(401);
    await bulk(w.service(w.serviceKeyA), { ticketIds: [ticketId], action: { type: 'RESTORE' } }).expect(401);
  });
});
