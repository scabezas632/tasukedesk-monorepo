import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import { LinearClientRejectedError, LinearUnexpectedResponseError, LinearConnectionRevokedError, LinearIssueNotAllowedError, LinearNotConnectedError, LinearProductNotLinkedError, LinearUnavailableError } from '../../../linear/domain/linear.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok, Some } from '../../../shared/kernel/result.js';
import type { TicketView } from '../../../ticketing/application/get-ticket.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { McpOpenLinearIssue } from '../mcp-open-linear-issue.js';
import { McpTicketAction } from '../mcp-ticket-action.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [], viaMcpClient: 'claude' };
const SCOPES = ['mcp:tickets', 'mcp:linear'];
const ISSUE = { identifier: 'ENG-123', url: 'https://linear.app/x/issue/ENG-123' };

function world(answer: { error?: DomainError; created?: boolean } = {}, groups: string[] = ['linearIssue']) {
  const logger = new FakeAppLogger();
  const calls = { commands: [] as unknown[], consumed: 0, refunded: 0 };
  const action = new McpTicketAction({
    facts: { idOfNumber: () => Promise.resolve(Some(TICKET)) },
    tickets: { execute: () => Promise.resolve(Ok({ viewer: 'AGENT', id: TICKET, number: 'BIL-7', productId: PRODUCT } as unknown as TicketView)) },
    clients: { actionAllowed: (_client, group) => Promise.resolve(groups.includes(group)) },
    products: { allowed: (_p, group) => Promise.resolve(groups.includes(group)), productsAllowing: (_g, ids) => Promise.resolve(groups.includes('linearIssue') ? ids : []) },
    limit: { consume: () => { calls.consumed += 1; return Promise.resolve({ allowed: true, retryAfterSeconds: 0 }); }, refund: () => { calls.refunded += 1; return Promise.resolve(); } },
    logger,
  });
  const open = new McpOpenLinearIssue({
    action,
    request: { execute: (command) => { calls.commands.push(command); return Promise.resolve((answer.error === undefined ? Ok({ created: answer.created ?? true, issue: ISSUE, previous: null }) : Err(answer.error)) as never); } },
    logger,
  });
  return { open, calls, logger };
}

const ask = (w: ReturnType<typeof world>, extra: { scopes?: readonly string[]; client?: McpClientId } = {}) =>
  w.open.execute({ actor: agent, client: extra.client ?? 'claude', scopes: extra.scopes ?? SCOPES, number: 'BIL-7' });

/** ADR-0156 §6: `open_linear_issue` behind the shared pipeline of the group «Linear». */
describe('McpOpenLinearIssue (ADR-0156 §6)', () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
  });

  it('asks RequestLinearIssue as the agent and answers whether it created the issue, its identifier and address, counting the unit', async () => {
    const view = (await ask(w)).unwrap();

    expect(view).toEqual({ ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', created: true, issue: ISSUE });
    expect(w.calls.commands).toEqual([{ actor: agent, ticketId: TICKET }]);
    expect(w.calls).toMatchObject({ consumed: 1, refunded: 0 });
  });

  it('answers the issue the ticket already had, without counting the unit', async () => {
    w = world({ created: false });

    expect((await ask(w)).unwrap()).toMatchObject({ created: false, issue: ISSUE });
    expect(w.calls).toMatchObject({ consumed: 1, refunded: 1 });
  });

  it('refuses Slackbot, a token without mcp:linear and a client without the group', async () => {
    expect((await ask(w, { client: 'slackbot' })).unwrapErr()).toEqual({ kind: 'unavailable' });
    expect((await ask(w, { scopes: ['mcp:tickets', 'mcp:edit'] })).unwrapErr()).toEqual({ kind: 'unavailable' });
    const withoutGroup = world({}, ['editTicket']);
    expect((await ask(withoutGroup)).unwrapErr()).toEqual({ kind: 'unavailable' });
    expect(withoutGroup.calls.commands).toEqual([]);
    expect(w.calls.commands).toEqual([]);
  });

  it.each<[string, DomainError, { kind: string }]>([
    ['a missing ticket', new TicketNotFoundError(), { kind: 'not_found' }],
    ['a product without a Linear link', new LinearProductNotLinkedError('NOT_LINKED'), { kind: 'not_linked' }],
    ['no connection to Linear', new LinearNotConnectedError(), { kind: 'linear_unavailable' }],
    ['a revoked connection', new LinearConnectionRevokedError(), { kind: 'linear_unavailable' }],
    ['Linear unavailable', new LinearUnavailableError(), { kind: 'linear_unavailable' }],
    ['a client Linear rejects', new LinearClientRejectedError(), { kind: 'linear_unavailable' }],
    ['an answer Linear should not give', new LinearUnexpectedResponseError(), { kind: 'linear_unavailable' }],
    ['an agent who may only read the ticket', new LinearIssueNotAllowedError(), { kind: 'unavailable' }],
  ])('answers %s with a closed refusal and gives the unit back', async (_name, error, refusal) => {
    w = world({ error });

    expect((await ask(w)).unwrapErr()).toEqual(refusal);
    expect(w.calls.refunded).toBe(1);
  });

  it('logs the closed code of a refusal by ids', async () => {
    w = world({ error: new LinearConnectionRevokedError() });
    await ask(w);

    expect(w.logger.warnings).toEqual([{ event: 'mcp_linear_refused', fields: expect.objectContaining({ ticketId: TICKET, client: 'claude', code: 'LINEAR_CONNECTION_REVOKED' }) }]);
  });

  it('lists with the keys of «Linear», never to Slackbot', async () => {
    expect(await w.open.listedFor({ actor: agent, client: 'claude', scopes: SCOPES })).toBe(true);
    expect(await world({}, ['editTicket']).open.listedFor({ actor: agent, client: 'claude', scopes: SCOPES })).toBe(false);
    expect(await w.open.listedFor({ actor: agent, client: 'slackbot', scopes: undefined })).toBe(false);
  });
});
