import { escalationSchema } from '@tasuke/contracts';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';

/**
 * Escalating a ticket with related tickets through the real wiring (ADR-0076 §2): the escalation schedules the link in its own transaction, the scheduler
 * task links each eligible related ticket as the agent who escalated (ADR-0066 §3: internal review, the ADR-0053 notice of its window), and the ones left out
 * are shown, with why, to the help desk on the escalation. Ids only in the task and the events (golden rule 7).
 */
describe('escalating a ticket with related tickets through the app (ADR-0076 §2)', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  let runner: ScheduledTaskRunner;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });
  beforeEach(async () => {
    await w.connection.collection('scheduled_tasks').deleteMany({});
  });

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const statuses = async () => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const role = (syncRole: string) => catalog.statuses.find((s) => s.syncRole === syncRole)?.id as string;
    const category = (name: string) => catalog.statuses.find((s) => s.category === name)?.id as string;
    return { REOPEN: role('REOPEN'), REVIEW: role('INTERNAL_REVIEW'), SOLVED: category('SOLVED') };
  };
  const relate = (ticketId: string, relatedTicketId: string) => w.as(w.http.post(`/v1/tickets/${ticketId}/related-tickets`), w.agent(w.ada)).send({ relatedTicketId }).expect(200);
  const escalate = async (ticketId: string): Promise<string> => {
    const teamId = (await w.teamIdsOf(w.grace))[0] as string;
    return ((await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId, reason: 'Duplicated charge', summary: 'Canary summary' }).expect(201)).body as { escalationId: string }).escalationId;
  };
  const view = async (escalationId: string, who = w.agent(w.ada)) => escalationSchema.parse((await w.as(w.http.get(`/v1/escalations/${escalationId}`), who).expect(200)).body);
  const statusOf = async (ticketId: string) => (await w.stored(ticketId))?.['statusId'] as unknown;
  const tasks = (type: string) => w.connection.collection('scheduled_tasks').find({ type }).toArray();

  it('links each eligible related ticket as the agent who escalated, and shows the one left out with why', async () => {
    const [origin, open, solved, status] = [await openTicket(), await openTicket(), await openTicket(), await statuses()];
    await relate(origin, open);
    await relate(solved, origin);
    await w.as(w.http.post(`/v1/tickets/${solved}/transitions`), w.agent(w.ada)).send({ statusId: status.REOPEN }).expect(200);
    await w.as(w.http.post(`/v1/tickets/${solved}/transitions`), w.agent(w.ada)).send({ statusId: status.SOLVED }).expect(200);

    const id = await escalate(origin);
    const [task, ...more] = await tasks('escalations.link-related-tickets');
    expect(more).toEqual([]);
    expect(task?.['payload']).toEqual({ escalationId: id, ticketId: origin, agentId: w.ada });
    expect(JSON.stringify(task)).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_NAME}`));
    expect((await view(id)).ticketIds).toEqual([origin]); // nothing linked until the task runs

    await runner.runDue();
    await w.dispatcher.drain();

    const escalation = await view(id);
    expect(escalation.ticketIds).toEqual([origin, open]);
    expect(escalation.relatedLinkSkips).toEqual([{ ticketId: solved, reason: 'SOLVED' }]);
    // ADR-0066 §3 for the linked ticket: internal review, and the window it opened, announced for its pre-created rule (ADR-0085 §9)
    expect(await statusOf(open)).toEqual(toBinary(status.REVIEW));
    expect(await w.count('outbox', { type: 'ticketing.escalation-window-opened', 'payload.ticketId': open })).toBe(1);
    expect(await w.count('scheduled_tasks', { type: 'ticketing.send-system-notice', 'payload.ticketId': open })).toBe(0);
    // golden rule 6: the SOLVED one is not reopened, nor told anything
    expect(await statusOf(solved)).toEqual(toBinary(status.SOLVED));
    expect(await w.count('scheduled_tasks', { type: 'ticketing.send-system-notice', 'payload.ticketId': solved })).toBe(0);
    const linked = await w.connection.collection('outbox').find({ type: 'escalations.ticket-linked', 'payload.escalationId': id }).toArray();
    expect(linked.map((event) => [(event['payload'] as { ticketId: string }).ticketId, (event['actor'] as { id: string }).id])).toEqual([[open, w.ada]]);
    expect((await tasks('escalations.link-related-tickets'))[0]?.['status']).toBe('COMPLETED');

    // the team the escalation is at reads it without the related tickets of the help desk
    expect((await view(id, w.agent(w.grace))).relatedLinkSkips).toEqual([]);
  });

  it('schedules nothing when the escalated ticket has no related tickets', async () => {
    const id = await escalate(await openTicket());
    expect(await tasks('escalations.link-related-tickets')).toEqual([]);
    expect((await view(id)).relatedLinkSkips).toEqual([]);
  });
});
