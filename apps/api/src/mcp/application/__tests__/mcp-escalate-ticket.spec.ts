import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { EscalatedTicketNotFoundError, EscalationActionNotAllowedError, InvalidEscalationDataError, InvalidEscalationTargetError, TicketNotEscalatableError } from '../../../escalations/domain/escalation.errors.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok, Some } from '../../../shared/kernel/result.js';
import type { TicketView } from '../../../ticketing/application/get-ticket.js';
import { McpEscalateTicket } from '../mcp-escalate-ticket.js';
import { McpTicketAction } from '../mcp-ticket-action.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const TEAM = '00000000-0000-7000-8000-0000000000c2';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000c3';
const ESCALATION = '00000000-0000-7000-8000-0000000000d9';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [], viaMcpClient: 'claude' };
const SCOPES = ['mcp:tickets', 'mcp:escalate'];

function world(error?: DomainError, groups: string[] = ['escalate']) {
  const logger = new FakeAppLogger();
  const calls = { commands: [] as unknown[], consumed: 0, refunded: 0, teamReads: 0, teamQueries: [] as unknown[] };
  const action = new McpTicketAction({
    facts: { idOfNumber: () => Promise.resolve(Some(TICKET)) },
    tickets: { execute: () => Promise.resolve(Ok({ viewer: 'AGENT', id: TICKET, number: 'BIL-7', productId: PRODUCT } as unknown as TicketView)) },
    clients: { actionAllowed: (_client, group) => Promise.resolve(groups.includes(group)) },
    products: { allowed: (_p, group) => Promise.resolve(groups.includes(group)), productsAllowing: (_g, ids) => Promise.resolve(groups.includes('escalate') ? ids : []) },
    limit: { consume: () => { calls.consumed += 1; return Promise.resolve({ allowed: true, retryAfterSeconds: 0 }); }, refund: () => { calls.refunded += 1; return Promise.resolve(); } },
    logger,
  });
  const escalate = new McpEscalateTicket({
    action,
    catalog: { escalationTeams: (actor, productId) => { calls.teamReads += 1; calls.teamQueries.push({ actor, productId }); return Promise.resolve([{ id: TEAM, name: 'Billing L2' }]); } },
    escalate: { execute: (command) => { calls.commands.push(command); return Promise.resolve((error === undefined ? Ok({ escalationId: ESCALATION }) : Err(error)) as never); } },
    logger,
  });
  return { escalate, calls, logger };
}

const ask = (w: ReturnType<typeof world>, extra: { teamId?: string; scopes?: readonly string[]; client?: McpClientId } = {}) =>
  w.escalate.execute({ actor: agent, client: extra.client ?? 'claude', scopes: extra.scopes ?? SCOPES, number: 'BIL-7', teamId: extra.teamId ?? TEAM, reason: 'Needs billing', summary: 'Charged twice' });

/** ADR-0156 §5: `escalate_ticket` behind the shared pipeline of the group «Derivar». */
describe('McpEscalateTicket (ADR-0156 §5)', () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
  });

  it('escalates through EscalateTicket as the agent and answers the ticket, the escalation and the team, keeping the unit', async () => {
    const view = (await ask(w)).unwrap();

    expect(view).toEqual({ ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', escalationId: ESCALATION, team: { id: TEAM, name: 'Billing L2' } });
    expect(w.calls.commands).toEqual([{ actor: agent, ticketId: TICKET, teamId: TEAM, reason: 'Needs billing', summary: 'Charged twice' }]);
    expect(w.calls).toMatchObject({ consumed: 1, refunded: 0 });
  });

  it('reads the targets with the actor of the call and the product of the resolved ticket', async () => {
    await ask(w);

    expect(w.calls.teamQueries).toEqual([{ actor: agent, productId: PRODUCT }]);
  });

  it('accepts the team id in any spelling and sends the canonical one', async () => {
    await ask(w, { teamId: TEAM.toUpperCase() });

    expect(w.calls.commands).toEqual([expect.objectContaining({ teamId: TEAM })]);
  });

  it('refuses a team that get_ticket_options would not offer, before the use case, giving the unit back', async () => {
    expect((await ask(w, { teamId: OTHER_TEAM })).unwrapErr()).toEqual({ kind: 'invalid_team' });
    expect(w.calls.commands).toEqual([]);
    expect(w.calls.refunded).toBe(1);
  });

  it('refuses Slackbot, a token without mcp:escalate and a client without the group', async () => {
    expect((await ask(w, { client: 'slackbot' })).unwrapErr()).toEqual({ kind: 'unavailable' });
    expect((await ask(w, { scopes: ['mcp:tickets', 'mcp:edit'] })).unwrapErr()).toEqual({ kind: 'unavailable' });
    const withoutGroup = world(undefined, ['editTicket']);
    expect((await ask(withoutGroup)).unwrapErr()).toEqual({ kind: 'unavailable' });
    expect(w.calls.commands).toEqual([]);
    expect(withoutGroup.calls.commands).toEqual([]);
    expect(withoutGroup.calls.teamReads).toBe(0);
  });

  it.each<[string, DomainError, { kind: string }]>([
    ['a missing ticket', new EscalatedTicketNotFoundError(), { kind: 'not_found' }],
    ['a team the use case refuses', new InvalidEscalationTargetError('NOT_FOUND'), { kind: 'invalid_team' }],
    ['texts the domain refuses', new InvalidEscalationDataError('reason'), { kind: 'invalid' }],
    ['an agent outside the owner team', new EscalationActionNotAllowedError(), { kind: 'unavailable' }],
    ['a ticket that takes no escalation', new TicketNotEscalatableError('SOLVED'), { kind: 'unavailable' }],
    ['a concurrent change', new ConcurrencyError('Ticket', TICKET), { kind: 'unavailable' }],
  ])('answers %s with a closed refusal and gives the unit back', async (_name, error, refusal) => {
    w = world(error);

    expect((await ask(w)).unwrapErr()).toEqual(refusal);
    expect(w.calls.refunded).toBe(1);
  });

  it('logs the closed code by ids, never the texts', async () => {
    w = world(new EscalationActionNotAllowedError());
    await ask(w);

    expect(w.logger.warnings).toEqual([{ event: 'mcp_escalate_refused', fields: expect.objectContaining({ ticketId: TICKET, client: 'claude', code: 'ESCALATION_ACTION_NOT_ALLOWED' }) }]);
    expect(JSON.stringify(w.logger.warnings)).not.toContain('Charged twice');
  });

  it('never logs the reason or the summary of a refusal', async () => {
    w = world(new EscalationActionNotAllowedError());
    await w.escalate.execute({ actor: agent, client: 'claude', scopes: SCOPES, number: 'BIL-7', teamId: TEAM, reason: 'SENTINEL-REASON-7731', summary: 'SENTINEL-SUMMARY-7731' });

    expect(w.logger.warnings.length).toBeGreaterThan(0);
    expect(JSON.stringify([w.logger.warnings, w.logger.errors, w.logger.infos])).not.toMatch(/SENTINEL/u);
  });

  it('lists with the keys of «Derivar», never to Slackbot', async () => {
    expect(await w.escalate.listedFor({ actor: agent, client: 'claude', scopes: SCOPES })).toBe(true);
    expect(await world(undefined, ['editTicket']).escalate.listedFor({ actor: agent, client: 'claude', scopes: SCOPES })).toBe(false);
    expect(await w.escalate.listedFor({ actor: agent, client: 'slackbot', scopes: undefined })).toBe(false);
  });
});
