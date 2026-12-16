import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { McpAction } from '../../../shared/kernel/mcp-actions.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { GetTicketQuery, TicketView } from '../../../ticketing/application/get-ticket.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { McpTicketAction } from '../mcp-ticket-action.js';
import type { McpActionRun, McpActionSpec } from '../mcp-ticket-action.js';
import type { McpActionAgent } from '../ports/mcp-action-rate-limit.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const OTHER = '00000000-0000-7000-8000-0000000000b2';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }, { productId: OTHER, role: 'AGENT' }], teamIds: [] };
const SCOPES = ['mcp:tickets', 'mcp:edit'];
const EDIT: McpActionSpec = { group: 'editTicket', scope: 'mcp:edit' };

interface Switches {
  client: boolean;
  product: boolean;
  visible: boolean;
  found: Option<string>;
  decision: { allowed: boolean; retryAfterSeconds: number };
  refundFault?: Error;
}

function world(overrides: Partial<Switches> = {}) {
  const state: Switches = { client: true, product: true, visible: true, found: Some(TICKET), decision: { allowed: true, retryAfterSeconds: 0 }, ...overrides };
  const logger = new FakeAppLogger();
  const calls = { clientKeys: [] as [McpClientId, McpAction][], productKeys: [] as [string, McpAction][], lookups: 0, reads: [] as GetTicketQuery[], consumed: [] as McpActionAgent[], refunded: [] as McpActionAgent[] };
  const action = new McpTicketAction({
    facts: { idOfNumber: () => { calls.lookups += 1; return Promise.resolve(state.found); } },
    tickets: {
      execute: (query) => {
        calls.reads.push(query);
        return Promise.resolve(state.visible ? Ok({ viewer: 'AGENT', id: TICKET, number: 'BIL-7', productId: PRODUCT } as unknown as TicketView) : Err(new TicketNotFoundError()));
      },
    },
    clients: { actionAllowed: (client, group) => { calls.clientKeys.push([client, group]); return Promise.resolve(state.client); } },
    products: {
      allowed: (productId, group) => { calls.productKeys.push([productId, group]); return Promise.resolve(state.product); },
      productsAllowing: (_group, ids) => Promise.resolve(state.product ? ids.slice(0, 1) : []),
    },
    limit: {
      consume: (who) => { calls.consumed.push(who); return Promise.resolve(state.decision); },
      refund: (who) => { calls.refunded.push(who); return state.refundFault === undefined ? Promise.resolve() : Promise.reject(state.refundFault); },
    },
    logger,
  });
  return { action, calls, state, logger };
}

const performed: { count: number; seen: unknown[] } = { count: 0, seen: [] };
const applyingNothing = (): Promise<McpActionRun<string>> => Promise.resolve({ value: 'nothing', applied: false });
const applying = (call: unknown): Promise<McpActionRun<string>> => {
  performed.count += 1;
  performed.seen.push(call);
  return Promise.resolve({ value: 'done', applied: true });
};
const refusalOf = (result: Result<unknown, unknown>): unknown => {
  expect(result.isErr()).toBe(true);
  return result.unwrapErr();
};
const ask = (action: McpTicketAction, perform: Parameters<McpTicketAction['run']>[2], extra: { scopes?: readonly string[] | undefined; client?: McpClientId; actor?: ActorRef; spec?: McpActionSpec } = {}) =>
  action.run(extra.spec ?? EDIT, { actor: extra.actor ?? agent, client: extra.client ?? 'claude', scopes: 'scopes' in extra ? extra.scopes : SCOPES, number: 'BIL-7' }, perform);

/** ADR-0156 §7, §9, §10: the pipeline every write tool shares: the keys in the order of `reply_to_ticket`, then the limit, then the action, with the unit given back when nothing was applied. */
describe('McpTicketAction (ADR-0156)', () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
    performed.count = 0;
    performed.seen = [];
  });

  it('runs the action as the agent with the ticket the agent sees, keeps the unit when it applied something and answers the value', async () => {
    const result = await ask(w.action, applying);

    expect(result.unwrap()).toBe('done');
    expect(performed.seen).toEqual([{ actor: agent, client: 'claude', ticket: { viewer: 'AGENT', id: TICKET, number: 'BIL-7', productId: PRODUCT } }]);
    expect(w.calls.clientKeys).toEqual([['claude', 'editTicket']]);
    expect(w.calls.productKeys).toEqual([[PRODUCT, 'editTicket']]);
    expect(w.calls.consumed).toEqual([{ tenantId: TEST_TENANT_ID, agentId: agent.type === 'AGENT' ? agent.agentId : '' }]);
    expect(w.calls.refunded).toEqual([]);
  });

  it('checks the keys of the group asked, whichever the group', async () => {
    await ask(w.action, applying, { spec: { group: 'internalNote', scope: 'mcp:note' }, scopes: ['mcp:tickets', 'mcp:note'] });

    expect(w.calls.clientKeys).toEqual([['claude', 'internalNote']]);
    expect(w.calls.productKeys).toEqual([[PRODUCT, 'internalNote']]);
  });

  it('refuses the Slack gate (no scopes) and Slackbot before anything else is asked', async () => {
    expect(refusalOf(await ask(w.action, applying, { scopes: undefined, client: 'slackbot' }))).toEqual({ kind: 'unavailable' });
    expect(refusalOf(await ask(w.action, applying, { client: 'slackbot' }))).toEqual({ kind: 'unavailable' });
    expect(w.calls).toMatchObject({ clientKeys: [], lookups: 0, consumed: [] });
    expect(performed.count).toBe(0);
  });

  it('refuses a caller that is not an agent', async () => {
    const automation = { type: 'SYSTEM', tenantId: TEST_TENANT_ID } as unknown as ActorRef;
    expect(refusalOf(await ask(w.action, applying, { actor: automation }))).toEqual({ kind: 'unavailable' });
    expect(w.calls).toMatchObject({ clientKeys: [], lookups: 0, consumed: [] });
  });

  it('refuses a token without the scope of the group, whatever other scope it holds', async () => {
    expect(refusalOf(await ask(w.action, applying, { scopes: ['mcp:tickets', 'mcp:reply'] }))).toEqual({ kind: 'unavailable' });
    expect(w.calls).toMatchObject({ clientKeys: [], lookups: 0, consumed: [] });
    expect(performed.count).toBe(0);
  });

  it('refuses when the client key is off, without looking up the ticket', async () => {
    w = world({ client: false });
    expect(refusalOf(await ask(w.action, applying))).toEqual({ kind: 'unavailable' });
    expect(w.calls).toMatchObject({ lookups: 0, reads: [], consumed: [] });
  });

  it('answers a ticket the agent cannot see exactly as a number nobody has', async () => {
    const unseen = world({ visible: false });
    const unknown = world({ found: None });

    expect(refusalOf(await ask(unseen.action, applying))).toEqual({ kind: 'not_found' });
    expect(refusalOf(await ask(unknown.action, applying))).toEqual({ kind: 'not_found' });
    expect(unseen.calls.productKeys).toEqual([]);
    expect(unseen.calls.consumed).toEqual([]);
    expect(performed.count).toBe(0);
  });

  it('reads the ticket as the agent of the call', async () => {
    await ask(w.action, applying);
    expect(w.calls.reads).toEqual([{ actor: agent, ticketId: TICKET }]);
  });

  it('refuses a ticket that a customer view would show (the agent view is the only one)', async () => {
    const customer = new McpTicketAction({ ...depsOf(w), tickets: { execute: () => Promise.resolve(Ok({ viewer: 'CONTACT' } as unknown as TicketView)) } });
    expect(refusalOf(await ask(customer, applying))).toEqual({ kind: 'not_found' });
  });

  it('refuses when the product key is off, before the limit is spent', async () => {
    w = world({ product: false });
    expect(refusalOf(await ask(w.action, applying))).toEqual({ kind: 'unavailable' });
    expect(w.calls.productKeys).toEqual([[PRODUCT, 'editTicket']]);
    expect(w.calls.consumed).toEqual([]);
  });

  it('refuses over the limit, saying when to retry, without running the action or refunding', async () => {
    w = world({ decision: { allowed: false, retryAfterSeconds: 600 } });
    expect(refusalOf(await ask(w.action, applying))).toEqual({ kind: 'rate_limited', retryAfterSeconds: 600 });
    expect(performed.count).toBe(0);
    expect(w.calls.refunded).toEqual([]);
  });

  it('gives the unit back when the call applied no change, and still answers what the action said', async () => {
    const result = await ask(w.action, applyingNothing);

    expect(result.unwrap()).toBe('nothing');
    expect(w.calls.refunded).toEqual(w.calls.consumed);
  });

  it('gives the unit back and rethrows when the action throws, and a refund that fails never hides the fault', async () => {
    const fault = new Error('database down');
    w = world({ refundFault: new Error('refund down') });

    await expect(ask(w.action, () => Promise.reject(fault))).rejects.toBe(fault);

    expect(w.calls.refunded).toHaveLength(1);
    expect(w.logger.errors.map((line) => line.event)).toEqual(['mcp_action_refund_failed']);
    expect(JSON.stringify(w.logger.errors)).not.toContain('database down');
  });

  describe('listedFor', () => {
    const caller = (extra: { client?: McpClientId; scopes?: readonly string[] | undefined } = {}) => ({ actor: agent, client: extra.client ?? 'claude', scopes: 'scopes' in extra ? extra.scopes : SCOPES });

    it('lists the group when the client has it and one of the agent products turned it on, whatever the scopes of the token', async () => {
      expect(await w.action.listedFor(EDIT, caller())).toBe(true);
      expect(await w.action.listedFor(EDIT, caller({ scopes: ['mcp:tickets'] }))).toBe(true);
    });

    it('does not list it without the client key, without a product switch, to Slackbot or to a caller without scopes', async () => {
      expect(await world({ client: false }).action.listedFor(EDIT, caller())).toBe(false);
      expect(await world({ product: false }).action.listedFor(EDIT, caller())).toBe(false);
      expect(await w.action.listedFor(EDIT, caller({ client: 'slackbot', scopes: undefined }))).toBe(false);
      expect(await w.action.listedFor(EDIT, caller({ scopes: undefined }))).toBe(false);
    });
  });
});

function depsOf(w: ReturnType<typeof world>) {
  return {
    facts: { idOfNumber: () => Promise.resolve(Some(TICKET)) },
    tickets: { execute: () => Promise.resolve(Err(new TicketNotFoundError())) },
    clients: { actionAllowed: () => Promise.resolve(true) },
    products: { allowed: () => Promise.resolve(true), productsAllowing: (_group: McpAction, ids: readonly string[]) => Promise.resolve(ids) },
    limit: { consume: () => Promise.resolve({ allowed: true as const, retryAfterSeconds: 0 }), refund: () => Promise.resolve() },
    logger: w.logger,
  };
}
