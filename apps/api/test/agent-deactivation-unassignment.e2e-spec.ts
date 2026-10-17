import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { TransitionTicket } from '../src/ticketing/application/transition-ticket.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * ADR-0065 §1, §3 through the real app: deactivating an agent through the API unassigns, once the event and the scheduler task ran, every ticket of theirs that
 * is neither CLOSED nor discarded, as the system and caused by the deactivation (audited); an agent reactivated before the work ran keeps their tickets.
 */
describe('deactivating an agent unassigns their open tickets (ADR-0065)', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  let runner: ScheduledTaskRunner;
  let owner: Headers;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });
  beforeEach(async () => {
    await w.connection.collection('scheduled_tasks').deleteMany({});
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
    owner = w.agent(w.root);
    await w.dispatcher.drain();
  });

  const open = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const assign = async (ticketId: string, agentId: string): Promise<void> => {
    await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.ada)).send({ agentId }).expect(200);
  };
  const adaActor = async (): Promise<ActorRef> => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) });
  /** Walks the ticket to CLOSED through the real transitions: the status with the REOPEN role, SOLVED, CLOSED. */
  const close = async (ticketId: string): Promise<void> => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const actor = await adaActor();
    const steps = [catalog.statuses.find((s) => s.syncRole === 'REOPEN'), catalog.statuses.find((s) => s.category === 'SOLVED'), catalog.statuses.find((s) => s.category === 'CLOSED')];
    for (const status of steps) expectOk(await w.app.get(TransitionTicket).execute({ actor, ticketId, toStatusId: status?.id as string }));
  };
  const assigneeOf = async (ticketId: string): Promise<string | null> => {
    const doc = await w.stored(ticketId);
    return doc?.['assigneeId'] === null || doc?.['assigneeId'] === undefined ? null : fromBinary(doc['assigneeId'] as never);
  };
  /** The event, then the scheduler task it schedules, then the events that task recorded (the audit projection among their consumers). */
  const runTheBackgroundWork = async (): Promise<void> => {
    await w.dispatcher.drain();
    await runner.runDue();
    await w.dispatcher.drain();
  };

  it('unassigns the open tickets once the event and the task ran, as the system, audited; a CLOSED ticket and another agent\'s are untouched', async () => {
    const [first, second, closed, gracesTicket] = [await open(), await open(), await open(), await open()];
    for (const ticketId of [first, second, closed]) await assign(ticketId, w.ada);
    await assign(gracesTicket, w.grace);
    await close(closed);

    await w.as(w.http.post(`/v1/agents/${w.ada}/deactivation`), owner).expect(204);
    expect(await assigneeOf(first)).toBe(w.ada); // not in the request: afterwards, by the event
    await runTheBackgroundWork();

    expect(await assigneeOf(first)).toBeNull();
    expect(await assigneeOf(second)).toBeNull();
    expect(await assigneeOf(closed)).toBe(w.ada); // CLOSED is immutable
    expect(await assigneeOf(gracesTicket)).toBe(w.grace);
    const deactivation = (await w.audit.listByAggregate('Agent', w.ada)).find((entry) => entry.eventType === 'identity.agent-deactivated');
    for (const ticketId of [first, second]) {
      const unassigned = (await w.audit.listByAggregate('Ticket', ticketId)).filter((entry) => entry.eventType === 'ticketing.ticket-unassigned');
      expect(unassigned).toHaveLength(1);
      expect(unassigned[0]).toMatchObject({ actor: { type: 'SYSTEM', id: 'agent-deactivated' }, facts: { ticketId, from: w.ada }, correlationId: deactivation?.correlationId });
    }
    expect((await w.audit.listByAggregate('Ticket', closed)).filter((entry) => entry.eventType === 'ticketing.ticket-unassigned')).toHaveLength(0);
    expect(await w.count('scheduled_tasks', { type: 'ticketing.unassign-deactivated-agent', status: 'COMPLETED' })).toBe(1);

    await runTheBackgroundWork(); // nothing more to do: a second run writes nothing
    expect((await w.audit.listByAggregate('Ticket', first)).filter((entry) => entry.eventType === 'ticketing.ticket-unassigned')).toHaveLength(1);
  });

  it('changes nothing for an agent reactivated before the work ran: their tickets stay theirs', async () => {
    const ticketId = await open();
    await assign(ticketId, w.ada);
    await w.as(w.http.post(`/v1/agents/${w.ada}/deactivation`), owner).expect(204);
    await w.as(w.http.post(`/v1/agents/${w.ada}/reactivation`), owner).expect(204);
    await runTheBackgroundWork();

    expect(await assigneeOf(ticketId)).toBe(w.ada);
    expect((await w.audit.listByAggregate('Ticket', ticketId)).filter((entry) => entry.eventType === 'ticketing.ticket-unassigned')).toHaveLength(0);
  });
});
