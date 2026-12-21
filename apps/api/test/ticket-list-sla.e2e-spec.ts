import { describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { SECRET_BODY, START, adminOf, ticketingWorld } from './support/ticketing-world.js';
import { GetProductSla, UpdateProductSla } from '../src/products/application/product-sla.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { expectOk } from './support/result.js';

interface Row {
  readonly id: string;
  readonly sla?: { readonly firstResponse: { readonly state: string; readonly standing: string; readonly dueAt: string | null }; readonly resolution: { readonly standing: string } };
}

/**
 * ADR-0058 §4 through the real app: the inbox (`sort=triage`) orders by priority and then the nearest SLA due instant, «Vencidos» (`breached=true`) keeps the
 * breached tickets, and a row and the agent's detail carry each clock's standing, read at the instant of the request. The customer never sees it.
 */
describe('the SLA in the inbox (ADR-0058 §4)', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  const agent = async (agentId: string): Promise<Record<string, string>> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const to = (iso: string) => w.clock.advance({ milliseconds: Date.parse(iso) - w.clock.now().getTime() });
  const open = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const list = async (query: string): Promise<Row[]> => ((await w.as(w.http.get(`/v1/tickets?${query}`), await agent(w.sam)).expect(200)).body as { items: Row[] }).items;

  it('orders by the nearest due instant, filters the breached tickets and shows the standing of each clock', async () => {
    to('2036-06-02T14:00:00.000Z'); // Monday 10:00 in Santiago: first response (8 business hours) due 18:00 (22:00Z)
    const first = await open();
    to('2036-06-02T15:00:00.000Z'); // 11:00: due Tuesday 10:00 (14:00Z)
    const second = await open();
    to('2036-06-02T15:30:00.000Z');
    await w.as(w.http.post(`/v1/tickets/${first}/messages`), await w.customer()).send({ body: 'Any news?' }).expect(201); // the first one waited less now
    // The wait alone would put `second` first; the nearest due instant puts `first` first.
    expect((await list('sort=triage')).map((r) => r.id)).toEqual([first, second]);

    to('2036-06-02T22:30:00.000Z'); // 18:30: the first response of `first` breached
    const breached = await list('breached=true&sort=triage');
    expect(breached.map((r) => r.id)).toEqual([first]);
    expect(breached[0]?.sla).toEqual({
      firstResponse: { state: 'RUNNING', standing: 'BREACHED', dueAt: '2036-06-02T22:00:00.000Z', breachedAt: null, metAt: null },
      resolution: { state: 'RUNNING', standing: 'ON_TIME', dueAt: expect.any(String), breachedAt: null, metAt: null },
    });
    expect((await list('breached=false')).map((r) => r.id).sort()).toEqual([first, second].sort());
    expect((await list('sort=triage')).find((r) => r.id === second)?.sla?.firstResponse.standing).toBe('AT_RISK'); // 7 of 8 hours by 18:30

    const detail = (await w.as(w.http.get(`/v1/tickets/${first}`), await agent(w.sam)).expect(200)).body as Row;
    expect(detail.sla?.firstResponse.standing).toBe('BREACHED');
    const customerView = (await w.as(w.http.get(`/v1/tickets/${first}`), await w.customer()).expect(200)).body as Record<string, unknown>;
    expect(customerView).not.toHaveProperty('sla');
  });

  // ADR-0074 §1: the Home's «SLA at risk or breached», nearest due first; a ticket enters it when its at-risk notice runs (ADR-0058 §5).
  it('lists the tickets at risk or breached nearest due first, and no ticket in a pending-communication status yet', async () => {
    to('2036-06-02T14:00:00.000Z');
    const first = await open();
    to('2036-06-02T15:00:00.000Z');
    const second = await open();
    to('2036-06-02T16:00:00.000Z'); // 12:00: neither is in its last quarter
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
    expect(await list('slaAtRisk=true')).toEqual([]);
    to('2036-06-02T22:30:00.000Z'); // 18:30: `first` breached, `second` at risk (7 of 8 hours)
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue(); // the at-risk notices run
    expect((await list('slaAtRisk=true&sort=due')).map((r) => r.id)).toEqual([first, second]);
    expect((await list('slaAtRisk=false')).map((r) => r.id).sort()).toEqual([first, second].sort());
    // ADR-0159 §6: at risk without the breached one, in the list, the counts and the search of a panel that shows both filters.
    expect((await list('slaAtRiskOnly=true')).map((r) => r.id)).toEqual([second]);
    expect(await list('syncRole=PENDING_COMMUNICATION')).toEqual([]); // nothing was escalated
  });

  it('refuses an at-risk flag that is not true or false and a sync role outside the fixed set', async () => {
    await w.as(w.http.get('/v1/tickets?slaAtRisk=yes'), await agent(w.sam)).expect(422);
    await w.as(w.http.get('/v1/tickets?slaAtRiskOnly=yes'), await agent(w.sam)).expect(422);
    await w.as(w.http.get('/v1/tickets?syncRole=Pendiente'), await agent(w.sam)).expect(422);
  });

  it('refuses a breached flag that is not true or false, and an old triage cursor without its due key', async () => {
    await w.as(w.http.get('/v1/tickets?breached=yes'), await agent(w.sam)).expect(422);
    const old = Buffer.from(JSON.stringify(['t', START.getTime(), '00000000-0000-7000-8000-000000000001', 2])).toString('base64url');
    await w.as(w.http.get(`/v1/tickets?sort=triage&cursor=${old}`), await agent(w.sam)).expect(422);
  });

  // Product decision (2026-10-15): while the product's SLA is off, its tickets neither show nor sort by their clocks, and are never «Vencidos».
  it('ignores the clocks of a product whose SLA is turned off, in the order and in «Vencidos», and brings them back when it is on again', async () => {
    to('2036-06-02T14:00:00.000Z');
    const first = await open();
    to('2036-06-02T15:00:00.000Z');
    const second = await open();
    to('2036-06-02T15:30:00.000Z');
    await w.as(w.http.post(`/v1/tickets/${first}/messages`), await w.customer()).send({ body: 'Any news?' }).expect(201);
    to('2036-06-02T22:30:00.000Z');
    const admin = adminOf(w.productA);
    const switchTo = async (enabled: boolean): Promise<void> => {
      const settings = expectOk(await w.app.get(GetProductSla).execute({ actor: admin, productId: w.productA }));
      expectOk(await w.app.get(UpdateProductSla).execute({ actor: admin, productId: w.productA, settings: { ...settings, enabled } }));
      await w.dispatcher.drain(); // products.sla-configured schedules the walk of the product's tickets
      await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
    };
    await switchTo(false);
    expect(await list('breached=true')).toEqual([]);
    const rows = await list('sort=triage');
    expect(rows.map((r) => r.id)).toEqual([second, first]); // no running clock any more: the longest wait first
    expect(rows.every((r) => r.sla === undefined)).toBe(true);
    await switchTo(true);
    expect((await list('breached=true')).map((r) => r.id)).toEqual([first]);
    expect((await list('sort=triage')).map((r) => r.id)).toEqual([first, second]);
  });
});
