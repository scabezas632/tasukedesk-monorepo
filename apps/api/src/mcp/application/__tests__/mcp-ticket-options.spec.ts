import { beforeEach, describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { McpAction } from '../../../shared/kernel/mcp-actions.js';
import type { McpContentKind } from '../../../shared/kernel/mcp-content.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { GetTicketQuery, TicketView } from '../../../ticketing/application/get-ticket.js';
import type { TicketDataCatalog } from '../../../ticketing/application/ports/ticket-data.reader.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { McpTicketOptions } from '../mcp-ticket-options.js';
import type { McpTicketOptionsCatalog, McpStatusOption } from '../ports/mcp-ticket-options-catalog.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const OWNER_TEAM = '00000000-0000-7000-8000-0000000000c1';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const agentOf = (teamIds: readonly string[]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds });
const agent = agentOf([OWNER_TEAM]);
const SCOPES = ['mcp:tickets'];
const choice = (id: string, name: string) => ({ id, name });

const statuses: McpStatusOption[] = [
  { id: 's-wait', name: 'Waiting', category: 'WAITING_CUSTOMER' },
  { id: 's-solved', name: 'Solved', category: 'SOLVED' },
  { id: 's-closed', name: 'Closed', category: 'CLOSED' },
];
const catalogOfData: TicketDataCatalog = {
  tags: [
    { id: 't1', name: 'VIP', archived: false },
    { id: 't2', name: 'Old', archived: true },
  ],
  fields: [
    { fieldId: 'f1', key: 'plan', label: 'Plan', type: 'SELECT', archived: false, options: [{ value: 'pro', label: 'Pro' }] },
    { fieldId: 'f2', key: 'contract', label: 'Contract', type: 'FILE', archived: false },
    { fieldId: 'f3', key: 'gone', label: 'Gone', type: 'TEXT', archived: true },
  ],
};

interface Switches {
  clientGroups: McpAction[];
  productGroups: McpAction[];
  kinds: McpContentKind[];
  visible: boolean;
  found: Option<string>;
  statusCategory: string;
  teamIds: readonly string[];
  discarded: boolean;
}

function world(overrides: Partial<Switches> = {}) {
  const state: Switches = { clientGroups: ['editTicket', 'escalate'], productGroups: ['editTicket', 'escalate'], kinds: ['ticketData'], visible: true, found: Some(TICKET), statusCategory: 'OPEN', teamIds: [OWNER_TEAM], discarded: false, ...overrides };
  const calls = { lookups: 0, reads: [] as GetTicketQuery[], kindsFor: [] as [McpClientId, string | null][], catalogs: [] as string[], statusReads: 0, topicReads: 0, agentReads: 0, teamReads: 0 };
  const catalog: McpTicketOptionsCatalog = {
    reachableStatuses: () => { calls.statusReads += 1; return Promise.resolve(statuses); },
    statusCategoryOf: () => Promise.resolve(None),
    activeTopics: () => { calls.topicReads += 1; return Promise.resolve([choice('tp1', 'Billing'), choice('tp2', 'Billing / Refunds')]); },
    assignableAgents: () => { calls.agentReads += 1; return Promise.resolve([choice('ag1', 'Ada'), choice('ag2', 'Grace')]); },
    escalationTeams: () => { calls.teamReads += 1; return Promise.resolve([choice('tm2', 'Billing L2')]); },
  };
  const options = new McpTicketOptions({
    facts: { idOfNumber: () => { calls.lookups += 1; return Promise.resolve(state.found); } },
    tickets: {
      execute: (query) => {
        calls.reads.push(query);
        const view = { viewer: 'AGENT', id: TICKET, number: 'BIL-7', productId: PRODUCT, ownerTeamId: OWNER_TEAM, statusId: 's-open', statusCategory: state.statusCategory, workflowVersion: 1, discard: state.discarded ? { reason: 'NOT_SUPPORT' } : null } as unknown as TicketView;
        return Promise.resolve(state.visible ? Ok(view) : Err(new TicketNotFoundError()));
      },
    },
    clients: { actionAllowed: (_client, group) => Promise.resolve(state.clientGroups.includes(group)) },
    products: {
      allowed: (_productId, group) => Promise.resolve(state.productGroups.includes(group)),
      productsAllowing: (group, ids) => Promise.resolve(state.productGroups.includes(group) ? ids.slice(0, 1) : []),
    },
    access: { kindsFor: (client, productId) => { calls.kindsFor.push([client, productId]); return Promise.resolve(state.kinds); } },
    data: { catalogOf: (productId) => { calls.catalogs.push(productId); return Promise.resolve(catalogOfData); } },
    catalog,
  });
  return { options, calls, state, actor: agentOf(state.teamIds) };
}

const ask = (w: ReturnType<typeof world>, extra: { scopes?: readonly string[] | undefined; client?: McpClientId } = {}) =>
  w.options.execute({ actor: w.actor, client: extra.client ?? 'claude', scopes: 'scopes' in extra ? extra.scopes : SCOPES, number: 'BIL-7' });
const refusalOf = (result: Result<unknown, unknown>): unknown => {
  expect(result.isErr()).toBe(true);
  return result.unwrapErr();
};

/** ADR-0156 §2: the options a write tool takes for one ticket: ids and names, only the groups the two keys allow, never an e-mail, never a closed status or a file field. */
describe('McpTicketOptions (ADR-0156 §2)', () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
  });

  it('answers, with «Editar el ticket», the statuses without the CLOSED category, the active topics, the four priorities and the assignable agents', async () => {
    const view = (await ask(w)).unwrap();

    expect(view.edit).toEqual({
      statuses: [choice('s-wait', 'Waiting'), choice('s-solved', 'Solved')],
      topics: [choice('tp1', 'Billing'), choice('tp2', 'Billing / Refunds')],
      priorities: [choice('LOW', 'Low'), choice('NORMAL', 'Normal'), choice('HIGH', 'High'), choice('URGENT', 'Urgent')],
      assignees: [choice('ag1', 'Ada'), choice('ag2', 'Grace')],
    });
    expect(view).toMatchObject({ ticketId: TICKET, productId: PRODUCT, number: 'BIL-7' });
    expect(JSON.stringify(view)).not.toContain('Closed');
  });

  it('adds the active tags and the shared fields without file fields only with the ticket data permission of the client and the product', async () => {
    const on = (await ask(w)).unwrap();

    expect(w.calls.kindsFor).toEqual([['claude', PRODUCT]]);
    expect(on.ticketData).toEqual({
      tags: [choice('t1', 'VIP')],
      moreTags: 0,
      fields: [{ key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'pro', label: 'Pro' }], moreOptions: 0 }],
    });

    const off = world({ kinds: [] });
    expect((await ask(off)).unwrap().ticketData).toBeNull();
    expect(off.calls.catalogs).toEqual([]); // the catalog is not even read
  });

  it('gives no ticket data to a client with only «Derivar»', async () => {
    const onlyEscalate = world({ clientGroups: ['escalate'] });
    const view = (await ask(onlyEscalate)).unwrap();

    expect(view.edit).toBeNull();
    expect(view.ticketData).toBeNull();
    expect(onlyEscalate.calls).toMatchObject({ statusReads: 0, topicReads: 0, agentReads: 0, catalogs: [] });
  });

  it('answers the teams it can be escalated to, only with «Derivar» and for an open ticket of the owner team', async () => {
    expect((await ask(w)).unwrap().escalate).toEqual({ teams: [choice('tm2', 'Billing L2')] });
    expect((await ask(world({ clientGroups: ['editTicket'] }))).unwrap().escalate).toBeNull();
    expect((await ask(world({ productGroups: ['editTicket'] }))).unwrap().escalate).toBeNull();
  });

  it.each([['SOLVED'], ['CLOSED']])('answers no team for a %s ticket, and none to an agent outside the owner team', async (category) => {
    const solved = world({ statusCategory: category });
    expect((await ask(solved)).unwrap().escalate).toEqual({ teams: [] });
    expect(solved.calls.teamReads).toBe(0);

    const outsider = world({ teamIds: [] });
    expect((await ask(outsider)).unwrap().escalate).toEqual({ teams: [] });
    expect(outsider.calls.teamReads).toBe(0);
  });

  it('answers no team for a discarded ticket, without reading the teams', async () => {
    const discarded = world({ discarded: true });

    expect((await ask(discarded)).unwrap().escalate).toEqual({ teams: [] });
    expect(discarded.calls.teamReads).toBe(0);
  });

  it('answers only the group the product allows', async () => {
    const view = (await ask(world({ productGroups: ['escalate'] }))).unwrap();
    expect(view.edit).toBeNull();
    expect(view.ticketData).toBeNull();
    expect(view.escalate).not.toBeNull();
  });

  it('refuses the Slack gate and Slackbot before anything is asked', async () => {
    expect(refusalOf(await ask(w, { scopes: undefined, client: 'slackbot' }))).toEqual({ kind: 'unavailable' });
    expect(refusalOf(await ask(w, { client: 'slackbot' }))).toEqual({ kind: 'unavailable' });
    expect(w.calls.lookups).toBe(0);
  });

  it('refuses without the key of either group in the client, before looking up the ticket', async () => {
    const none = world({ clientGroups: [] });
    expect(refusalOf(await ask(none))).toEqual({ kind: 'unavailable' });
    expect(none.calls).toMatchObject({ lookups: 0, reads: [] });
  });

  it('answers a ticket the agent cannot see exactly as a number nobody has', async () => {
    expect(refusalOf(await ask(world({ visible: false })))).toEqual({ kind: 'not_found' });
    expect(refusalOf(await ask(world({ found: None })))).toEqual({ kind: 'not_found' });
  });

  it('refuses when the product allows neither group', async () => {
    expect(refusalOf(await ask(world({ productGroups: [] })))).toEqual({ kind: 'unavailable' });
  });

  describe('listedFor', () => {
    const caller = (extra: { client?: McpClientId; scopes?: readonly string[] | undefined } = {}) => ({ actor: agent, client: extra.client ?? 'claude', scopes: 'scopes' in extra ? extra.scopes : SCOPES });

    it('lists it with the key of «Editar el ticket» or of «Derivar» in the client and one product with the same group on', async () => {
      expect(await w.options.listedFor(caller())).toBe(true);
      expect(await world({ clientGroups: ['escalate'] }).options.listedFor(caller())).toBe(true);
      expect(await world({ clientGroups: ['editTicket'], productGroups: ['editTicket'] }).options.listedFor(caller())).toBe(true);
    });

    it('does not list it when the group the client has is off in every product, with neither key, to Slackbot or without scopes', async () => {
      expect(await world({ clientGroups: ['editTicket'], productGroups: ['escalate'] }).options.listedFor(caller())).toBe(false);
      expect(await world({ clientGroups: ['internalNote'], productGroups: ['internalNote'] }).options.listedFor(caller())).toBe(false);
      expect(await w.options.listedFor(caller({ client: 'slackbot', scopes: undefined }))).toBe(false);
      expect(await w.options.listedFor(caller({ scopes: undefined }))).toBe(false);
    });
  });
});
