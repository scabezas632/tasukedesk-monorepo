import { escalationSchema } from '@tasuke/contracts';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { expectOk } from './support/result.js';
import { admin, SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * ADR-0065 §2, §3 through the real app: deactivating a specialist through the API releases, once the event and the scheduler task ran, the escalations they
 * held: IN_PROGRESS back to PENDING, AWAITING_INFORMATION waiting without a taker (the answer then puts it PENDING), as the system and audited; the ticket does
 * not move. A specialist reactivated before the work ran keeps what they took.
 */
describe('deactivating an agent releases the escalations they took (ADR-0065)', () => {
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

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const act = (escalationId: string, action: string, who: Headers, body: Record<string, unknown> = {}) => w.as(w.http.post(`/v1/escalations/${escalationId}/${action}`), who).send(body);
  /** An escalation of a new ticket to Grace's team, which Grace took. */
  const takenByGrace = async (): Promise<{ ticketId: string; escalationId: string }> => {
    const ticketId = await openTicket();
    const teamId = (await w.teamIdsOf(w.grace))[0] as string;
    const { escalationId } = (await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId, reason: 'Duplicated charge', summary: 'Card 4242' }).expect(201)).body as { escalationId: string };
    await act(escalationId, 'take', w.agent(w.grace)).expect(200);
    return { ticketId, escalationId };
  };
  const view = async (escalationId: string) => escalationSchema.parse((await w.as(w.http.get(`/v1/escalations/${escalationId}`), w.agent(w.ada)).expect(200)).body);
  const releasedEntries = async (escalationId: string) => (await w.audit.listByAggregate('Escalation', escalationId)).filter((entry) => entry.eventType === 'escalations.escalation-released');
  const runTheBackgroundWork = async (): Promise<void> => {
    await w.dispatcher.drain();
    await runner.runDue();
    await w.dispatcher.drain();
  };

  it('releases what the specialist held once the event and the task ran, as the system and audited, without moving the ticket', async () => {
    const working = await takenByGrace();
    const waiting = await takenByGrace();
    await act(waiting.escalationId, 'request-information', w.agent(w.grace), { question: 'Which card?' }).expect(200);
    const statuses = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot().statuses;
    const review = statuses.find((s) => s.syncRole === 'INTERNAL_REVIEW')?.id as string;
    const asked = statuses.find((s) => s.syncRole === 'INFORMATION_REQUESTED')?.id as string; // ADR-0125 §3: the waiting one is the help desk's turn

    await w.dispatcher.drain();
    const notices = await w.count('agent_notifications');
    await w.as(w.http.post(`/v1/agents/${w.grace}/deactivation`), owner).expect(204);
    expect(await view(working.escalationId)).toMatchObject({ state: 'IN_PROGRESS', takerId: w.grace }); // not in the request: afterwards, by the event
    await runTheBackgroundWork();

    expect(await view(working.escalationId)).toMatchObject({ state: 'PENDING', takerId: null, redirectCount: 0 });
    expect(await view(waiting.escalationId)).toMatchObject({ state: 'AWAITING_INFORMATION', takerId: null });
    for (const [{ ticketId, escalationId }, statusId] of [[working, review], [waiting, asked]] as const) {
      expect((await w.stored(ticketId))?.['statusId']).toEqual(toBinary(statusId)); // where the window put it: the release does not move it (ADR-0055 §5)
      const entries = await releasedEntries(escalationId);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ actor: { type: 'SYSTEM', id: 'agent-deactivated' }, facts: { escalationId, agentId: w.grace } });
    }
    expect(await w.count('agent_notifications')).toBe(notices); // the team is not told (product decision of 2026-10-17)

    // The help desk answers the escalation that waited: nobody holds it, so it goes back to the queue of the team.
    expect((await act(waiting.escalationId, 'provide-information', w.agent(w.ada), { answer: 'The Visa' }).expect(200)).body).toEqual({ escalationId: waiting.escalationId, state: 'PENDING' });

    await runTheBackgroundWork(); // nothing more to do
    expect(await releasedEntries(working.escalationId)).toHaveLength(1);
  });

  it('changes nothing for a specialist reactivated before the work ran: what they took stays theirs', async () => {
    const { escalationId } = await takenByGrace();
    await w.as(w.http.post(`/v1/agents/${w.grace}/deactivation`), owner).expect(204);
    await w.as(w.http.post(`/v1/agents/${w.grace}/reactivation`), owner).expect(204);
    await runTheBackgroundWork();

    expect(await view(escalationId)).toMatchObject({ state: 'IN_PROGRESS', takerId: w.grace });
    expect(await releasedEntries(escalationId)).toHaveLength(0);
  });
});
