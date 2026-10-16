import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { GetProductSla, UpdateProductSla } from '../src/products/application/product-sla.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { adminOf, SECRET_BODY, START, ticketingWorld } from './support/ticketing-world.js';

interface Page {
  readonly items: ReadonlyArray<{ readonly id: string }>;
  readonly nextCursor: string | null;
}

/**
 * Product decision of 2026-10-16 through the real app: the queue of a team (`GET /v1/escalations`) and «Mis derivaciones» (`GET /v1/me/escalations`) keep their
 * grouping and, within it, put the nearest due instant of a running level clock of the current leg first; the escalations without one go last. A product created
 * now has its SLA on with the default calendar (Monday to Friday 09:00 to 18:00 in America/Santiago) and level targets (NORMAL: 4 h to take, 18 h to resolve).
 * Everything runs on the fake clock, never on the hour of the machine.
 */
describe('escalations through the app: the queues ordered by SLA urgency', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  let specialists: string;

  beforeEach(async () => {
    // START is Sunday 2036-06-01 12:00Z, closed: move to Monday 10:00 in Santiago (14:00Z), inside the opening hours.
    w.clock.advance({ milliseconds: Date.parse('2036-06-02T14:00:00.000Z') - START.getTime() });
    specialists = (await w.teamIdsOf(w.grace))[0] as string;
  });

  const agent = async (agentId: string): Promise<Record<string, string>> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const escalate = async (): Promise<string> => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    return ((await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), await agent(w.ada)).send({ teamId: specialists, reason: 'Duplicated charge', summary: 'Check the card' }).expect(201)).body as { escalationId: string }).escalationId;
  };
  const act = async (escalationId: string, action: string, body: Record<string, unknown> = {}): Promise<void> => {
    await w.as(w.http.post(`/v1/escalations/${escalationId}/${action}`), await agent(w.grace)).send(body).expect(200);
  };
  const teamQueue = async (query = ''): Promise<Page> => (await w.as(w.http.get(`/v1/escalations?teamId=${specialists}${query}`), await agent(w.grace)).expect(200)).body as Page;
  const mine = async (query = ''): Promise<Page> => (await w.as(w.http.get(`/v1/me/escalations?scope=team${query}`), await agent(w.ada)).expect(200)).body as Page;
  const ids = (page: Page): string[] => page.items.map((row) => row.id);
  const everyPage = async (list: (query: string) => Promise<Page>): Promise<string[]> => {
    const seen: string[] = [];
    let page = await list('&limit=1');
    seen.push(...ids(page));
    while (page.nextCursor !== null && seen.length < 10) {
      page = await list(`&limit=1&cursor=${page.nextCursor}`);
      seen.push(...ids(page));
    }
    return seen;
  };
  const switchSlaTo = async (enabled: boolean): Promise<void> => {
    const admin = adminOf(w.productA);
    const settings = expectOk(await w.app.get(GetProductSla).execute({ actor: admin, productId: w.productA }));
    expectOk(await w.app.get(UpdateProductSla).execute({ actor: admin, productId: w.productA, settings: { ...settings, enabled } }));
    await w.dispatcher.drain(); // products.sla-configured schedules the walk of the product's escalations
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
  };

  /** In the order of opening: due to be taken at 18:00Z, taken (due to be resolved on Wednesday), due to be taken at 18:30Z, and one waiting for information. */
  const seed = async () => {
    const early = await escalate();
    w.clock.advance({ minutes: 30 });
    const taken = await escalate();
    await act(taken, 'take');
    const late = await escalate();
    const waiting = await escalate();
    await act(waiting, 'take');
    await act(waiting, 'request-information', { question: 'Which card?' });
    return { early, taken, late, waiting };
  };

  it('lists both queues by the nearest running due within their groups, those without a running clock last, a page at a time', async () => {
    const { early, taken, late, waiting } = await seed();
    expect(ids(await teamQueue())).toEqual([early, late, taken, waiting]);
    expect(await everyPage(teamQueue)).toEqual([early, late, taken, waiting]);
    // «Mis derivaciones» keeps those waiting for the help desk first
    expect(ids(await mine())).toEqual([waiting, early, late, taken]);
    expect(await everyPage(mine)).toEqual([waiting, early, late, taken]);
  });

  it('lists the escalations of a product whose SLA is turned off in their order without clocks, and by urgency again when it is on', async () => {
    const { early, taken, late, waiting } = await seed();
    await switchSlaTo(false);
    expect(ids(await teamQueue())).toEqual([waiting, late, taken, early]); // newest first, as without clocks
    expect(ids(await mine())).toEqual([waiting, early, taken, late]); // oldest first in each group
    await switchSlaTo(true);
    expect(ids(await teamQueue())).toEqual([early, late, taken, waiting]);
    expect(ids(await mine())).toEqual([waiting, early, late, taken]);
  });

  it('refuses a cursor made before the due key with 422, in both queues', async () => {
    const { early } = await seed();
    const old = Buffer.from(JSON.stringify([early])).toString('base64url');
    await w.as(w.http.get(`/v1/escalations?teamId=${specialists}&cursor=${old}`), await agent(w.grace)).expect(422);
    await w.as(w.http.get(`/v1/me/escalations?scope=team&cursor=o${old}`), await agent(w.ada)).expect(422);
  });
});
