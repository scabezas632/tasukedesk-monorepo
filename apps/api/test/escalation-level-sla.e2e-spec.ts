import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import { CreateTeam } from '../src/products/application/create-team.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { expectOk } from './support/result.js';
import { adminOf, SECRET_BODY, SECRET_EMAIL, START, ticketingWorld } from './support/ticketing-world.js';

interface StoredClock {
  readonly targetMinutes: number;
  readonly elapsedMinutes: number;
  readonly state: string;
  readonly since: Date;
  readonly dueAt: Date | null;
  readonly breachedAt: Date | null;
  readonly metAt: Date | null;
}
interface StoredLeg {
  readonly startedAt: Date;
  readonly sla: { readonly priority: string; readonly take: StoredClock; readonly resolve: StoredClock } | null;
}

/**
 * The level SLA of an escalation through the real app (ADR-0058 §6, ADR-0059): a product created now has its SLA on with the default calendar (Monday to Friday
 * 09:00 to 18:00 in America/Santiago, UTC-4 in June) and the default level targets (NORMAL: 4 h to take, 18 h to resolve).
 */
describe('escalations through the app: the level SLA clocks and their notices', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  let runner: ScheduledTaskRunner;
  let specialists: string;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });
  beforeEach(async () => {
    // START is Sunday 2036-06-01 12:00Z, closed: move to Monday 10:00 in Santiago (14:00Z), inside the opening hours.
    w.clock.advance({ milliseconds: Date.parse('2036-06-02T14:00:00.000Z') - START.getTime() });
    specialists = (await w.teamIdsOf(w.grace))[0] as string;
    expectOk(await w.app.get(AddTeamMember).execute({ actor: adminOf(w.productA), teamId: specialists, agentId: w.sam })); // a SUPERVISOR of the product in the team
  });

  const at = (iso: string): Date => new Date(iso);
  /** An agent token issued now: the clock moves hours ahead in these tests, past the 15 minutes of the ones the world issued. */
  const agent = async (agentId: string): Promise<Record<string, string>> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const escalate = async (ticketId: string): Promise<string> =>
    ((await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), await agent(w.ada)).send({ teamId: specialists, reason: 'Duplicated charge', summary: 'Check the card' }).expect(201)).body as { escalationId: string }).escalationId;
  const act = async (escalationId: string, action: string, agentId: string, body: Record<string, unknown> = {}) =>
    w.as(w.http.post(`/v1/escalations/${escalationId}/${action}`), await agent(agentId)).send(body).expect(200);
  const legsOf = async (escalationId: string): Promise<StoredLeg[]> => ((await w.connection.collection('escalations').findOne({ _id: toBinary(escalationId) }))?.['legs'] ?? []) as StoredLeg[];
  const noticesOf = async (agentId: string): Promise<Array<[string, string]>> =>
    ((await w.as(w.http.get('/v1/me/notifications'), await agent(agentId)).expect(200)).body as { items: Array<{ kind: string; ticketId: string }> }).items.map((n) => [n.kind, n.ticketId]);
  const slaNoticesOf = async (agentId: string): Promise<Array<[string, string]>> => (await noticesOf(agentId)).filter(([kind]) => kind.startsWith('ESCALATION_SLA_'));
  const runDueAt = async (iso: string): Promise<void> => {
    w.clock.advance({ milliseconds: Date.parse(iso) - w.clock.now().getTime() });
    await w.dispatcher.drain();
    await runner.runDue();
  };

  it('tells the team supervisors that an untaken escalation is at risk and then breached, once each, and nobody about a met target', async () => {
    const ticketId = await openTicket();
    const escalationId = await escalate(ticketId);
    const [leg] = await legsOf(escalationId);
    expect(leg?.sla).toMatchObject({
      priority: 'NORMAL',
      take: { state: 'RUNNING', targetMinutes: 240, dueAt: at('2036-06-02T18:00:00.000Z') }, // Monday 14:00 in Santiago
      resolve: { state: 'RUNNING', targetMinutes: 1080, dueAt: at('2036-06-04T14:00:00.000Z') }, // 18 business hours: 8 on Monday, 9 on Tuesday, Wednesday 10:00
    });

    await runDueAt('2036-06-02T16:59:00.000Z'); // 12:59: 179 minutes, not yet at risk
    expect(await slaNoticesOf(w.sam)).toEqual([]);
    await runDueAt('2036-06-02T17:00:00.000Z'); // 13:00: a quarter of the target left
    expect(await slaNoticesOf(w.sam)).toEqual([['ESCALATION_SLA_AT_RISK', ticketId]]);
    // The API shows how each clock stands now, in the view and in the queue of the team: at risk from the instant its notice was due.
    const view = (await w.as(w.http.get(`/v1/escalations/${escalationId}`), await agent(w.grace)).expect(200)).body as { sla: unknown };
    expect(view.sla).toEqual({
      take: { state: 'RUNNING', standing: 'AT_RISK', dueAt: '2036-06-02T18:00:00.000Z' },
      resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2036-06-04T14:00:00.000Z' },
      // ADR-0060 §8.6: the policy of the leg, the default «Estándar» of the product (its id is the product's)
      policyId: w.productA,
      policyName: 'Estándar',
      policyDeleted: false,
    });
    const queue = (await w.as(w.http.get(`/v1/escalations?teamId=${specialists}`), await agent(w.grace)).expect(200)).body as { items: Array<{ id: string; sla: { take: { standing: string } } | null }> };
    expect(queue.items.map((row) => [row.id, row.sla?.take.standing])).toEqual([[escalationId, 'AT_RISK']]);
    expect(await noticesOf(w.grace)).toEqual([['ESCALATION_OPENED', ticketId]]); // an AGENT of the team: only the supervisors hear of an untaken one
    await runDueAt('2036-06-02T18:00:00.000Z');
    expect(await slaNoticesOf(w.sam)).toEqual([['ESCALATION_SLA_BREACHED', ticketId], ['ESCALATION_SLA_AT_RISK', ticketId]]);
    const notices = (await w.as(w.http.get('/v1/me/notifications'), await agent(w.sam)).expect(200)).body as unknown;
    expect(JSON.stringify(notices)).not.toMatch(new RegExp(`${SECRET_EMAIL}|Duplicated|Check the card|my card`)); // golden rule 7: ids and the number only

    await act(escalationId, 'take', w.grace); // late: the time to take is met after its breach
    expect((await legsOf(escalationId))[0]?.sla?.take).toMatchObject({ state: 'STOPPED', metAt: at('2036-06-02T18:00:00.000Z'), breachedAt: at('2036-06-02T18:00:00.000Z') });
    const ofTicket = (await w.as(w.http.get(`/v1/tickets/${ticketId}/escalations`), await agent(w.ada)).expect(200)).body as { items: Array<{ sla: { take: unknown } }> };
    expect(ofTicket.items[0]?.sla.take).toEqual({ state: 'STOPPED', standing: 'MET', breachedAt: '2036-06-02T18:00:00.000Z', metAt: '2036-06-02T18:00:00.000Z' });
    await runDueAt('2036-06-03T18:30:00.000Z'); // Tuesday 14:30: 810 of 1080 minutes, the time to resolve is at risk: its taker hears of it
    await runDueAt('2036-06-04T14:00:00.000Z'); // and of its breach
    expect(await noticesOf(w.grace)).toEqual([['ESCALATION_SLA_BREACHED', ticketId], ['ESCALATION_SLA_AT_RISK', ticketId], ['ESCALATION_OPENED', ticketId]]);
    expect((await slaNoticesOf(w.sam)).length).toBe(2); // the supervisors no longer: somebody took it
  });

  it('pauses the time to resolve while waiting for information, and its notices with it', async () => {
    const ticketId = await openTicket();
    const escalationId = await escalate(ticketId);
    await act(escalationId, 'take', w.grace);
    w.clock.advance({ minutes: 60 });
    await act(escalationId, 'request-information', w.grace, { question: 'Which card?' });
    await runDueAt('2036-06-05T14:00:00.000Z'); // days later: nothing counts, nobody is told
    expect(await noticesOf(w.grace)).toEqual([['ESCALATION_OPENED', ticketId]]);
    expect((await legsOf(escalationId))[0]?.sla?.resolve).toMatchObject({ state: 'PAUSED', elapsedMinutes: 60, dueAt: null });
    await act(escalationId, 'provide-information', w.ada, { answer: 'Visa' }); // Thursday 10:00 in Santiago
    // 60 minutes counted, 1020 left: 8 h on Thursday, 9 h on Friday → Friday 18:00 in Santiago (22:00Z).
    expect((await legsOf(escalationId))[0]?.sla?.resolve).toMatchObject({ state: 'RUNNING', elapsedMinutes: 60, dueAt: at('2036-06-06T22:00:00.000Z') });
  });

  it('restarts the clocks on a redirect to a team of the same level and keeps those of the leg it left (ADR-0019, ADR-0058 §6)', async () => {
    const support = expectOk(await w.app.get(CreateTeam).execute({ actor: adminOf(w.productA), productId: w.productA, name: 'Soporte técnico', level: 2 })).teamId;
    const ticketId = await openTicket();
    const escalationId = await escalate(ticketId);
    w.clock.advance({ minutes: 90 });
    await act(escalationId, 'redirect', w.grace, { teamId: support, reason: 'Card networks' });
    const [left, current] = await legsOf(escalationId);
    expect(left?.sla?.take).toMatchObject({ state: 'STOPPED', elapsedMinutes: 90, metAt: null });
    expect(current?.startedAt).toEqual(at('2036-06-02T15:30:00.000Z'));
    expect(current?.sla?.take).toMatchObject({ state: 'RUNNING', elapsedMinutes: 0, targetMinutes: 240, dueAt: at('2036-06-02T19:30:00.000Z') });
    // The notices of the leg it left are cancelled; those of the new leg wait for its instants.
    const tasks = await w.connection.collection('scheduled_tasks').find({ type: 'escalations.level-sla-notice', 'payload.escalationId': escalationId }).toArray();
    const pendingLegs = tasks.filter((task) => task['status'] === 'PENDING').map((task) => (task['payload'] as { leg: number }).leg);
    expect(pendingLegs).toEqual([1, 1, 1, 1]);
    await runDueAt('2036-06-02T18:00:00.000Z'); // the first leg's take would have breached now
    expect(await slaNoticesOf(w.sam)).toEqual([]);
  });
});
