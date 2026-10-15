import { replyScheduledSchema } from '@tasuke/contracts';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { GetProductSla, UpdateProductSla } from '../src/products/application/product-sla.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { expectOk } from './support/result.js';
import { adminOf, SECRET_BODY, START, ticketingWorld } from './support/ticketing-world.js';

interface StoredClock {
  readonly targetMinutes: number;
  readonly elapsedMinutes: number;
  readonly state: string;
  readonly since: Date;
  readonly dueAt: Date | null;
  readonly breachedAt: Date | null;
  readonly metAt: Date | null;
}
interface StoredSla {
  readonly pausedForCustomerReply: boolean;
  readonly firstResponse: StoredClock;
  readonly resolution: StoredClock;
}

/**
 * The customer's SLA clocks through the real app (ADR-0058 §3, §7, §8): a product created now has its SLA on with the default calendar (Monday to Friday 09:00
 * to 18:00 in America/Santiago, UTC-4 in June) and targets; the clocks live on the ticket and change in the unit of work of what moves them.
 */
describe('tickets through the app: the customer SLA clocks', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  let runner: ScheduledTaskRunner;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });
  beforeEach(() => {
    // START is Sunday 2036-06-01 12:00Z, closed: move to Monday 10:00 in Santiago (14:00Z), inside the opening hours.
    w.clock.advance({ milliseconds: Date.parse('2036-06-02T14:00:00.000Z') - START.getTime() });
  });

  const openAsCustomer = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  /** An agent token issued now: the clock moves hours ahead in these tests, past the 15 minutes of the ones the world issued. */
  const agent = async (agentId: string): Promise<Record<string, string>> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const customerWrites = async (ticketId: string) => w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Here is what you asked for' }).expect(201);
  /** Replies as Ada and checks the status of the answer (an async helper cannot hand back an unsent request: awaiting it sends it). */
  const reply = async (ticketId: string, body: Record<string, unknown> = {}, status = 201) => w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), await agent(w.ada)).send({ body: 'We are on it', ...body }).expect(status);
  const deliverDue = async (): Promise<void> => {
    w.clock.advance({ seconds: 10 }); // the product's undo window
    await runner.runDue();
    await w.dispatcher.drain(); // the effects of ReplyDelivered
  };
  const slaOf = async (ticketId: string): Promise<StoredSla> => (await w.stored(ticketId))?.['sla'] as StoredSla;
  const statuses = async () => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const byCategory = (category: string) => catalog.statuses.find((s) => s.category === category)?.id as string;
    return { SOLVED: byCategory('SOLVED') };
  };

  it('runs both clocks through a ticket’s life: open → reply delivered → waiting → customer writes → solved → reopened', async () => {
    const ticketId = await openAsCustomer();
    expect(await slaOf(ticketId)).toMatchObject({
      pausedForCustomerReply: false,
      firstResponse: { state: 'RUNNING', targetMinutes: 480, elapsedMinutes: 0, dueAt: new Date('2036-06-02T22:00:00.000Z') }, // Monday 18:00 in Santiago
      resolution: { state: 'RUNNING', targetMinutes: 1620, dueAt: new Date('2036-06-05T14:00:00.000Z') }, // 27 business hours: Thursday 10:00
    });

    w.clock.advance({ minutes: 30 });
    await reply(ticketId);
    expect((await slaOf(ticketId)).firstResponse.state).toBe('RUNNING'); // scheduled only: nothing is met (golden rule 4)
    await deliverDue();
    const delivered = new Date(w.clock.now());
    const waiting = await slaOf(ticketId);
    expect(waiting.firstResponse).toMatchObject({ state: 'STOPPED', metAt: delivered, dueAt: null, breachedAt: null });
    expect(waiting.resolution).toMatchObject({ state: 'PAUSED', dueAt: null }); // the ticket waits for its customer (WAITING_CUSTOMER)
    expect(waiting.resolution.elapsedMinutes).toBeCloseTo(30 + 10 / 60, 6);

    w.clock.advance({ minutes: 120 }); // the wait does not count
    await customerWrites(ticketId);
    const resumed = await slaOf(ticketId);
    expect(resumed.resolution).toMatchObject({ state: 'RUNNING', since: new Date(w.clock.now()), elapsedMinutes: waiting.resolution.elapsedMinutes });

    w.clock.advance({ minutes: 60 });
    await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), await agent(w.ada)).send({ statusId: (await statuses()).SOLVED }).expect(200);
    const solved = await slaOf(ticketId);
    expect(solved.resolution).toMatchObject({ state: 'STOPPED', metAt: new Date(w.clock.now()) });
    expect(solved.resolution.elapsedMinutes).toBeCloseTo(waiting.resolution.elapsedMinutes + 60, 6);

    w.clock.advance({ minutes: 45 });
    await customerWrites(ticketId); // ADR-0035: a SOLVED ticket is reopened; the resolution resumes with the time it had
    expect((await slaOf(ticketId)).resolution).toMatchObject({ state: 'RUNNING', metAt: null, elapsedMinutes: solved.resolution.elapsedMinutes });
    expect((await slaOf(ticketId)).firstResponse.metAt).toEqual(delivered); // final
  });

  it('moves the due instants of running clocks after a change of the calendar, in the background, keeping the time counted (ADR-0059 §3)', async () => {
    const ticketId = await openAsCustomer(); // Monday 10:00 in Santiago: the resolution is due Thursday 10:00
    w.clock.advance({ minutes: 60 });
    const admin = adminOf(w.productA);
    const settings = expectOk(await w.app.get(GetProductSla).execute({ actor: admin, productId: w.productA }));
    expectOk(await w.app.get(UpdateProductSla).execute({ actor: admin, productId: w.productA, settings: { ...settings, calendar: { ...settings.calendar, holidays: ['2036-06-03'] } } })); // Tuesday
    expect((await slaOf(ticketId)).resolution.dueAt).toEqual(new Date('2036-06-05T14:00:00.000Z')); // not yet: the recompute runs in the background
    await w.dispatcher.drain(); // products.sla-configured schedules the recompute of the product
    await runner.runDue();
    // 60 minutes counted; 1560 left from Monday 11:00: 7 h on Monday, Tuesday a holiday, 9 h on Wednesday and on Thursday, 1 h on Friday.
    expect((await slaOf(ticketId)).resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 60, since: new Date(w.clock.now()), dueAt: new Date('2036-06-06T14:00:00.000Z') });
    await w.dispatcher.drain();
    await runner.runDue(); // again: nothing moves
    expect((await slaOf(ticketId)).resolution.dueAt).toEqual(new Date('2036-06-06T14:00:00.000Z'));
  });

  describe('the mark «Esperar respuesta del cliente» on a reply (ADR-0058 §3, D11)', () => {
    const escalate = async (ticketId: string): Promise<string> => {
      const specialists = (await w.teamIdsOf(w.grace))[0] as string;
      const created = await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), await agent(w.ada)).send({ teamId: specialists, reason: 'Duplicated charge', summary: 'Check the card' }).expect(201);
      return (created.body as { escalationId: string }).escalationId;
    };
    const act = async (escalationId: string, action: string, body: Record<string, unknown> = {}) => w.as(w.http.post(`/v1/escalations/${escalationId}/${action}`), await agent(w.grace)).send(body).expect(200);

    it('pauses the clocks of an escalated ticket on the delivery of the marked reply, until the customer writes; the status does not change', async () => {
      const ticketId = await openAsCustomer();
      await escalate(ticketId);
      const escalatedStatus = (await w.stored(ticketId))?.['statusId'] as unknown;
      expect((await slaOf(ticketId)).resolution.state).toBe('RUNNING'); // ON_HOLD does not pause by default: the customer still waits

      replyScheduledSchema.parse((await reply(ticketId, { awaitCustomerReply: true })).body);
      expect((await slaOf(ticketId)).resolution.state).toBe('RUNNING'); // scheduled only
      await deliverDue();
      expect(await slaOf(ticketId)).toMatchObject({ pausedForCustomerReply: true, firstResponse: { state: 'STOPPED' }, resolution: { state: 'PAUSED' } });
      expect((await w.stored(ticketId))?.['statusId']).toEqual(escalatedStatus);

      w.clock.advance({ minutes: 30 });
      await customerWrites(ticketId);
      expect(await slaOf(ticketId)).toMatchObject({ pausedForCustomerReply: false, resolution: { state: 'RUNNING', since: new Date(w.clock.now()) } });
    });

    it('ends the pause when the escalation window closes', async () => {
      const ticketId = await openAsCustomer();
      const escalationId = await escalate(ticketId);
      await reply(ticketId, { awaitCustomerReply: true });
      await deliverDue();
      expect((await slaOf(ticketId)).pausedForCustomerReply).toBe(true);
      await act(escalationId, 'take');
      await act(escalationId, 'resolve', { resolution: 'Refunded' });
      expect(await slaOf(ticketId)).toMatchObject({ pausedForCustomerReply: false, resolution: { state: 'RUNNING' } });
    });

    it('pauses nothing for a marked reply that was undone', async () => {
      const ticketId = await openAsCustomer();
      await escalate(ticketId);
      const { id } = replyScheduledSchema.parse((await reply(ticketId, { awaitCustomerReply: true })).body);
      await w.as(w.http.post(`/v1/tickets/${ticketId}/replies/${id}/cancel`), await agent(w.ada)).expect(200);
      await deliverDue();
      expect(await slaOf(ticketId)).toMatchObject({ pausedForCustomerReply: false, resolution: { state: 'RUNNING' } });
    });

    it('refuses the mark on a ticket without open escalations with 409 REPLY_MARK_NOT_APPLICABLE, scheduling nothing; a mark that is not a boolean is 422', async () => {
      const ticketId = await openAsCustomer();
      const tasks = await w.count('scheduled_tasks');
      expect(w.problem(await reply(ticketId, { awaitCustomerReply: true }, 409)).code).toBe('REPLY_MARK_NOT_APPLICABLE');
      expect(w.problem(await reply(ticketId, { awaitCustomerReply: 'yes' }, 422)).code).toBe('VALIDATION_FAILED');
      expect(await w.count('scheduled_tasks')).toBe(tasks);
      await reply(ticketId, { awaitCustomerReply: false });
    });
  });
});
