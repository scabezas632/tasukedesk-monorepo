import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, START, ticketingWorld } from './support/ticketing-world.js';

interface Notice {
  readonly kind: string;
  readonly slaClock?: string | null;
  readonly ticketId: string;
  readonly ticketNumber: string;
}

/**
 * ADR-0058 §5 through the real app: a running clock schedules its at-risk and breach notices; when they are due the ticket checks them again and the bell of
 * the right people gets one notice each: the assignee, or the help desk's supervisors while nobody has the ticket. Never twice, never the customer's data.
 */
describe('SLA notices through the app (ADR-0058 §5)', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  let runner: ScheduledTaskRunner;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });
  beforeEach(async () => {
    // Monday 10:00 in Santiago (14:00Z): the default calendar is open; NORMAL first response is 8 business hours, due at 18:00 (22:00Z).
    w.clock.advance({ milliseconds: Date.parse('2036-06-02T14:00:00.000Z') - START.getTime() });
    expectOk(await w.app.get(AddTeamMember).execute({ actor: adminOf(w.productA), teamId: w.helpDeskA, agentId: w.sam })); // Sam supervises the help desk
  });

  const agent = async (agentId: string): Promise<Record<string, string>> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const at = async (iso: string): Promise<void> => {
    w.clock.advance({ milliseconds: Date.parse(iso) - w.clock.now().getTime() });
    await runner.runDue();
    await w.dispatcher.drain();
  };
  const bellOf = async (agentId: string): Promise<{ readonly items: readonly Notice[]; readonly raw: string }> => {
    const response = await w.as(w.http.get('/v1/me/notifications'), await agent(agentId)).expect(200);
    return { items: (response.body as { items: Notice[] }).items, raw: response.text };
  };
  const slaNoticesOf = async (agentId: string) => (await bellOf(agentId)).items.filter((n) => n.kind.startsWith('SLA_')).map((n) => [n.kind, n.slaClock]);

  it('tells the supervisors while nobody has the ticket, then the assignee; once per clock and kind; ids and the number only', async () => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;

    await at('2036-06-02T19:59:00.000Z');
    expect(await slaNoticesOf(w.sam)).toEqual([]); // not at risk yet

    await at('2036-06-02T20:00:00.000Z'); // 16:00 in Santiago: a quarter of the first response is left
    expect(await slaNoticesOf(w.sam)).toEqual([['SLA_AT_RISK', 'FIRST_RESPONSE']]);
    expect(await slaNoticesOf(w.ada)).toEqual([]); // a plain agent of the help desk is no supervisor
    const bell = await bellOf(w.sam);
    expect(bell.items[0]).toMatchObject({ ticketId, ticketNumber: expect.stringMatching(/^AAA-\d+$/) });
    for (const secret of [SECRET_BODY, SECRET_EMAIL, SECRET_NAME]) expect(bell.raw).not.toContain(secret); // golden rule 7

    await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), await agent(w.sam)).send({ agentId: w.ada }).expect(200);
    await at('2036-06-02T22:00:00.000Z'); // 18:00: the first response breached
    expect(await slaNoticesOf(w.ada)).toEqual([['SLA_BREACHED', 'FIRST_RESPONSE']]);
    expect(await slaNoticesOf(w.sam)).toEqual([['SLA_AT_RISK', 'FIRST_RESPONSE']]);
    // The history of the ticket tells both marks with the target of the clock (ADR-0067 §3): NORMAL first response, 8 business hours.
    const history = (await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), await agent(w.sam)).expect(200)).body as { items: { type: string }[] };
    expect(history.items.filter((line) => line.type.startsWith('SLA_'))).toMatchObject([
      { type: 'SLA_BREACHED', clock: 'FIRST_RESPONSE', targetMinutes: 480 },
      { type: 'SLA_AT_RISK', clock: 'FIRST_RESPONSE', targetMinutes: 480 },
    ]);

    await at('2036-06-03T22:00:00.000Z'); // a day later: nothing is repeated
    expect(await slaNoticesOf(w.ada)).toEqual([['SLA_BREACHED', 'FIRST_RESPONSE']]);
  });

  it('a clock that stops before its notices are due sends none: the stale tasks do nothing', async () => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await w.as(w.http.post(`/v1/tickets/${ticketId}/discard`), await agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    await at('2036-06-08T22:00:00.000Z'); // long after both targets
    expect(await slaNoticesOf(w.sam)).toEqual([]);
  });
});
