import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { EscalationSummaryRow, ListMyHelpDeskEscalationsQuery, ListTeamEscalationsQuery } from '../../../escalations/application/escalation-queries.js';
import { EscalationQueueNotAllowedError } from '../../../escalations/domain/escalation.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { ListEscalationFacts } from '../list-escalation-facts.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000d1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000d2';
const BACKEND = '00000000-0000-7000-8000-0000000000d3';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const TAKER = '00000000-0000-7000-8000-0000000000a2';
const CANARY = 'CANARY';
const at = new Date('2026-11-09T10:00:00Z');
const later = new Date('2026-11-09T12:00:00Z');
const never = new Date('9999-12-31T00:00:00Z');
const clock = (standing: 'ON_TIME' | 'AT_RISK' | 'BREACHED') => ({ state: 'RUNNING' as const, standing, dueAt: at, breachedAt: null, metAt: null });

const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK, SPECIALISTS, BACKEND, SPECIALISTS] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000c9', productId: PRODUCT, companyScope: false };

/** A row of a list of escalations, with a canary in every text a person wrote: none of it may reach a tool's answer. */
const rowOf = (id: string, teamId: string, dueKey: Date = never): EscalationSummaryRow => ({
  id,
  productId: PRODUCT,
  ticketIds: ['00000000-0000-7000-8000-0000000000e1', '00000000-0000-7000-8000-0000000000e2'],
  ownerTeamId: HELP_DESK,
  state: 'IN_PROGRESS',
  teamId,
  level: 2,
  takerId: TAKER,
  redirectCount: 0,
  openedAt: at,
  legStartedAt: at,
  levelSla: null,
  levelSlaDueKey: dueKey,
  closedAt: null,
  tickets: [{ id: '00000000-0000-7000-8000-0000000000e1', number: 'BIL-7', subject: `${CANARY} linked subject`, excerpt: `${CANARY} linked excerpt`, priority: 'HIGH' }],
  sla: { take: { ...clock('ON_TIME'), state: 'STOPPED' }, resolve: clock('BREACHED') },
});

type Page = Result<{ readonly items: readonly EscalationSummaryRow[]; readonly nextCursor: string | null }, EscalationQueueNotAllowedError | InvalidListQueryError>;
const names = (table: Record<string, string>) => ({ nameOf: (id: string): Promise<Option<string>> => Promise.resolve(id in table ? Some(table[id] as string) : None) });

/** ADR-0077 §2–§3: `list_my_escalations` reads «Mis derivaciones» and the queues of the agent's teams with the panel's own use cases, and answers facts only. */
describe('ListEscalationFacts', () => {
  let helpDeskPage: Page;
  let queues: Record<string, Page>;
  let helpDeskAsked: ListMyHelpDeskEscalationsQuery[];
  let queueAsked: ListTeamEscalationsQuery[];
  let query: ListEscalationFacts;
  let logger: FakeAppLogger;
  let failingQueues: Set<string>;

  beforeEach(() => {
    logger = new FakeAppLogger();
    failingQueues = new Set();
    helpDeskPage = Ok({ items: [rowOf('e1', SPECIALISTS)], nextCursor: null });
    queues = {};
    helpDeskAsked = [];
    queueAsked = [];
    query = new ListEscalationFacts({
      helpDesk: { execute: (q) => (helpDeskAsked.push(q), Promise.resolve(helpDeskPage)) },
      teamQueue: {
        execute: (q) => {
          queueAsked.push(q);
          if (failingQueues.has(q.teamId)) return Promise.reject(new TypeError(`${CANARY} store down for ${q.teamId}`));
          return Promise.resolve(queues[q.teamId] ?? Err(new EscalationQueueNotAllowedError()));
        },
      },
      teams: names({ [SPECIALISTS]: 'Finance', [BACKEND]: 'Backend' }),
      agents: { displayNameOf: names({ [TAKER]: 'Tomás' }).nameOf },
      logger,
    });
  });

  it.each(['all', 'assigned', 'opened'] as const)('asks «Mis derivaciones» in the view %s as the agent, at most 10 rows', async (view) => {
    await query.execute({ actor: agent, view });

    expect(helpDeskAsked).toEqual([{ actor: agent, scope: view, state: 'open', limit: 10 }]);
    expect(queueAsked).toEqual([]);
  });

  it('asks «Todas» without a view, as the panel does', async () => {
    await query.execute({ actor: agent });

    expect(helpDeskAsked).toEqual([{ actor: agent, scope: 'all', state: 'open', limit: 10 }]);
  });

  // ADR-0136 §5: an escalation without a live take clock (its team does not measure it, or it is suspended) has `take: null` in the facts.
  it('answers `take: null` for an escalation without a live take clock, and the time to resolve as ever', async () => {
    helpDeskPage = Ok({ items: [{ ...rowOf('e1', SPECIALISTS), sla: { take: null, resolve: clock('BREACHED') } }], nextCursor: null });

    const view = await query.execute({ actor: agent, view: 'all' });

    expect(view.escalations.map((row) => row.sla)).toEqual([{ take: null, resolve: 'BREACHED' }]);
  });

  it('answers each escalation as facts, names in place of ids', async () => {
    const view = await query.execute({ actor: agent, view: 'all' });

    expect(view).toEqual({
      escalations: [{ escalationId: 'e1', productId: PRODUCT, state: 'IN_PROGRESS', teamName: 'Finance', level: 2, assigneeName: 'Tomás', sla: { take: 'ON_TIME', resolve: 'BREACHED' }, linkedTickets: 2 }],
      queueTeamId: null,
    });
    expect(JSON.stringify(view)).not.toContain(CANARY);
    expect(JSON.stringify(view)).not.toContain('BIL-7');
  });

  it('merges the queues of the agent\'s teams in the order of a queue, nearest due first then newest, at most 10, skipping a queue it may not read', async () => {
    queues[SPECIALISTS] = Ok({ items: [rowOf('e2', SPECIALISTS, later), ...Array.from({ length: 6 }, (_, n) => rowOf(`s${n}`, SPECIALISTS))], nextCursor: 'x' });
    queues[BACKEND] = Ok({ items: [rowOf('e1', BACKEND, at), rowOf('e3', BACKEND), rowOf('e9', BACKEND), rowOf('e4', BACKEND), rowOf('e5', BACKEND)], nextCursor: null });

    const view = await query.execute({ actor: agent, view: 'teams' });

    expect(queueAsked).toEqual([HELP_DESK, SPECIALISTS, BACKEND].map((teamId) => ({ actor: agent, teamId, state: 'open', limit: 10 })));
    expect(helpDeskAsked).toEqual([]);
    expect(view.escalations.map((row) => row.escalationId)).toEqual(['e1', 'e2', 's5', 's4', 's3', 's2', 's1', 's0', 'e9', 'e5']);
    expect(view.escalations.map((row) => row.teamName).slice(0, 2)).toEqual(['Backend', 'Finance']);
  });

  it('skips a queue whose read fails, as the other teams\' queues still answer, with one log line that names only the error', async () => {
    queues[BACKEND] = Ok({ items: [rowOf('e3', BACKEND)], nextCursor: null });
    failingQueues.add(SPECIALISTS);

    const view = await query.execute({ actor: agent, view: 'teams' });

    expect(view.escalations.map((row) => row.escalationId)).toEqual(['e3']);
    expect(logger.errors).toEqual([{ event: 'mcp_escalation_queue_failed', fields: { errorName: 'TypeError' } }]);
    expect(JSON.stringify(logger.errors)).not.toContain(SPECIALISTS);
  });

  it('logs nothing for a queue the agent may not read: it is skipped as empty', async () => {
    queues[BACKEND] = Ok({ items: [rowOf('e3', BACKEND)], nextCursor: null });

    expect((await query.execute({ actor: agent, view: 'teams' })).escalations.map((row) => row.escalationId)).toEqual(['e3']);
    expect(logger.errors).toEqual([]);
  });

  it('names the team of the queue for the link when the agent is in exactly one team', async () => {
    const single: ActorRef = { ...agent, teamIds: [SPECIALISTS] };
    queues[SPECIALISTS] = Ok({ items: [], nextCursor: null });

    expect(await query.execute({ actor: single, view: 'teams' })).toEqual({ escalations: [], queueTeamId: SPECIALISTS });
  });

  it('answers nothing to anyone but an agent, before reading anything', async () => {
    expect(await query.execute({ actor: customer, view: 'teams' })).toEqual({ escalations: [], queueTeamId: null });
    expect([...helpDeskAsked, ...queueAsked]).toEqual([]);
  });

  it('answers nothing when «Mis derivaciones» refuses', async () => {
    helpDeskPage = Err(new EscalationQueueNotAllowedError());

    expect((await query.execute({ actor: agent, view: 'opened' })).escalations).toEqual([]);
  });
});
