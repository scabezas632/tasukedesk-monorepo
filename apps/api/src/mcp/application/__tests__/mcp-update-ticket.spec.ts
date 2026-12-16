import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import type { McpContentKind } from '../../../shared/kernel/mcp-content.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { TicketView } from '../../../ticketing/application/get-ticket.js';
import type { TicketDataCatalog } from '../../../ticketing/application/ports/ticket-data.reader.js';
import {
  AssigneeNotInProductError,
  AssignmentNotAllowedError,
  CustomFieldInvalidError,
  PriorityChangeNotAllowedError,
  TicketNotModifiableError,
  TopicNotAvailableError,
  TransitionNotAllowedError,
  TicketHasOpenDependenciesError,
  TagNotAvailableError,
  TicketNotFoundError,
} from '../../../ticketing/domain/ticketing.errors.js';
import { McpTicketAction } from '../mcp-ticket-action.js';
import { McpUpdateTicket } from '../mcp-update-ticket.js';
import type { McpUpdateTicketQuery } from '../mcp-update-ticket.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const STATUS = '00000000-0000-7000-8000-0000000000f1';
const CURRENT = '00000000-0000-7000-8000-0000000000f2';
const TOPIC = '00000000-0000-7000-8000-0000000000d1';
const AGENT2 = '00000000-0000-7000-8000-0000000000a2';
const TAG = '00000000-0000-7000-8000-0000000000c1';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const SCOPES = ['mcp:tickets', 'mcp:edit'];

const dataCatalog: TicketDataCatalog = {
  tags: [],
  fields: [
    { fieldId: 'f1', key: 'plan', label: 'Plan', type: 'SELECT', archived: false },
    { fieldId: 'f2', key: 'contract', label: 'Contract', type: 'FILE', archived: false },
    { fieldId: 'f3', key: 'gone', label: 'Gone', type: 'TEXT', archived: true },
    { fieldId: 'f4', key: 'seats', label: 'Seats', type: 'NUMBER', archived: false },
  ],
};

interface Switches {
  kinds: McpContentKind[];
  category: Option<StatusCategory>;
  errors: Partial<Record<'priority' | 'topic' | 'assign' | 'tags' | 'fields' | 'status', DomainError>>;
  unchanged: string[];
  throws?: 'priority' | 'topic' | 'status' | 'fields';
  categoryThrows?: boolean;
  limitAllowed: boolean;
}

function world(overrides: Partial<Switches> = {}) {
  const state: Switches = { kinds: ['ticketData'], category: Some('OPEN'), errors: {}, unchanged: [], limitAllowed: true, ...overrides };
  const logger = new FakeAppLogger();
  const calls: { order: string[]; commands: Record<string, unknown>; consumed: number; refunded: number; kindsFor: [McpClientId, string | null][]; categories: string[]; faults: number } = { order: [], commands: {}, consumed: 0, refunded: 0, kindsFor: [], categories: [], faults: 0 };
  /** A use case of the fake world: it records the call and answers the value, the refusal set for it or a fault. Typed `never` so each fake takes the shape of the use case it stands for. */
  const step = (name: keyof Switches['errors'], command: unknown, value: unknown): Promise<never> => {
    calls.order.push(name);
    calls.commands[name] = command;
    if (state.throws === name) return Promise.reject(new Error('database down with secret text'));
    const error = state.errors[name];
    return Promise.resolve((error === undefined ? Ok(value) : Err(error)) as never);
  };
  const action = new McpTicketAction({
    facts: { idOfNumber: () => Promise.resolve(Some(TICKET)) },
    tickets: { execute: () => Promise.resolve(Ok({ viewer: 'AGENT', id: TICKET, number: 'BIL-7', productId: PRODUCT, statusId: CURRENT } as unknown as TicketView)) },
    clients: { actionAllowed: () => Promise.resolve(true) },
    products: { allowed: () => Promise.resolve(true), productsAllowing: (_group, ids) => Promise.resolve(ids) },
    limit: {
      consume: () => { calls.consumed += 1; return Promise.resolve({ allowed: state.limitAllowed, retryAfterSeconds: 30 }); },
      refund: () => { calls.refunded += 1; return Promise.resolve(); },
    },
    logger,
  });
  const update = new McpUpdateTicket({
    action,
    catalog: { statusCategoryOf: (_actor, _product, statusId) => { calls.categories.push(statusId); return state.categoryThrows === true ? Promise.reject(new Error('catalog down with secret text')) : Promise.resolve(state.category); } },
    access: { kindsFor: (client, productId) => { calls.kindsFor.push([client, productId]); return Promise.resolve(state.kinds); } },
    data: { catalogOf: () => Promise.resolve(dataCatalog) },
    priority: { execute: (command) => step('priority', command, { changed: !state.unchanged.includes('priority') }) },
    topic: { execute: (command) => step('topic', command, { changed: !state.unchanged.includes('topic') }) },
    assign: { execute: (command) => step('assign', command, { assigneeId: command.assigneeId, changed: !state.unchanged.includes('assign') }) },
    tags: { execute: (command) => step('tags', command, { changed: !state.unchanged.includes('tags'), tagIds: [] }) },
    fields: { execute: (command) => step('fields', command, { customFields: [], changed: !state.unchanged.includes('fields') }) },
    transition: { execute: (command) => step('status', command, { statusId: command.toStatusId, statusCategory: 'OPEN' as StatusCategory }) },
    logger,
    markFault: () => { calls.faults += 1; },
  });
  return { update, calls, state, logger };
}

const ask = (w: ReturnType<typeof world>, changes: Partial<McpUpdateTicketQuery>, extra: { scopes?: readonly string[] | undefined; client?: McpClientId } = {}) =>
  w.update.execute({ actor: agent, client: extra.client ?? 'claude', scopes: 'scopes' in extra ? extra.scopes : SCOPES, number: 'BIL-7', ...changes });

const ALL: Partial<McpUpdateTicketQuery> = { priority: 'HIGH', topicId: TOPIC, assigneeId: AGENT2, tags: { add: [TAG], remove: [] }, fields: { plan: 'pro' }, statusId: STATUS };

/** ADR-0156 §3: `update_ticket` behind the shared pipeline: one use case per change in a fixed order, the status last, never a CLOSED one, stopping at the first refusal. */
describe('McpUpdateTicket (ADR-0156 §3)', () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
  });

  it('applies priority, topic, assignee, tags, fields and the status, in that order, each as the agent of the call, and keeps the unit', async () => {
    const view = (await ask(w, ALL)).unwrap();

    expect(w.calls.order).toEqual(['priority', 'topic', 'assign', 'tags', 'fields', 'status']);
    expect(view).toEqual({ ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', applied: ['priority', 'topic', 'assignee', 'tags', 'fields', 'status'], refused: null });
    expect(w.calls.commands).toEqual({
      priority: { actor: agent, ticketId: TICKET, priority: 'HIGH' },
      topic: { actor: agent, ticketId: TICKET, topicId: TOPIC },
      assign: { actor: agent, ticketId: TICKET, assigneeId: AGENT2 },
      tags: { actor: agent, ticketId: TICKET, add: [TAG], remove: [] },
      fields: { actor: agent, ticketId: TICKET, values: { plan: 'pro' } },
      status: { actor: agent, ticketId: TICKET, toStatusId: STATUS },
    });
    expect(w.calls).toMatchObject({ consumed: 1, refunded: 0 });
  });

  it('calls only the use cases of the changes asked, and null leaves the ticket unassigned', async () => {
    const view = (await ask(w, { assigneeId: null })).unwrap();

    expect(w.calls.order).toEqual(['assign']);
    expect(w.calls.commands).toEqual({ assign: { actor: agent, ticketId: TICKET, assigneeId: null } });
    expect(view.applied).toEqual(['assignee']);
  });

  it('tells apart a change that changed nothing: it is not applied, and a call with nothing applied gives the unit back', async () => {
    w = world({ unchanged: ['priority'] });

    const view = (await ask(w, { priority: 'HIGH' })).unwrap();

    expect(view).toMatchObject({ applied: [], refused: null });
    expect(w.calls).toMatchObject({ consumed: 1, refunded: 1 });
  });

  it('skips a status the ticket is already in', async () => {
    const view = (await ask(w, { statusId: CURRENT })).unwrap();

    expect(w.calls.order).toEqual([]);
    expect(view).toMatchObject({ applied: [], refused: null });
    expect(w.calls.refunded).toBe(1);
  });

  describe('never a CLOSED status', () => {
    it('refuses it before any use case, with nothing applied and the unit given back', async () => {
      w = world({ category: Some('CLOSED') });

      const view = (await ask(w, { ...ALL })).unwrap();

      expect(w.calls.order).toEqual([]);
      expect(w.calls.categories).toEqual([STATUS]);
      expect(view).toMatchObject({ applied: [], refused: { change: 'status', reason: 'closed_status' } });
      expect(w.calls.refunded).toBe(1);
    });

    it('refuses a status the catalog does not know (it fails closed), before any use case and with the unit given back', async () => {
      w = world({ category: None });

      const view = (await ask(w, { statusId: STATUS })).unwrap();

      expect(w.calls.order).toEqual([]);
      expect(view).toMatchObject({ applied: [], refused: { change: 'status', reason: 'not_available' } });
      expect(w.calls.refunded).toBe(1);
    });

    it('compares the id in its canonical form: an uppercase id of a CLOSED status is refused and the transition never runs', async () => {
      w = world({ category: Some('CLOSED') });

      const view = (await ask(w, { statusId: STATUS.toUpperCase() })).unwrap();

      expect(w.calls.categories).toEqual([STATUS]);
      expect(w.calls.order).toEqual([]);
      expect(view).toMatchObject({ applied: [], refused: { change: 'status', reason: 'closed_status' } });
    });

    it('transitions with the canonical id', async () => {
      await ask(w, { statusId: STATUS.toUpperCase() });

      expect(w.calls.commands['status']).toMatchObject({ toStatusId: STATUS });
    });

    it('refuses the status, never the call, when the catalog cannot be read, logging the error name only', async () => {
      w = world({ categoryThrows: true });

      const view = (await ask(w, { statusId: STATUS })).unwrap();

      expect(w.calls.order).toEqual([]);
      expect(view).toMatchObject({ applied: [], refused: { change: 'status', reason: 'unavailable' } });
      expect(JSON.stringify(w.logger.errors)).not.toContain('secret text');
      expect(w.logger.errors.map((line) => line.event)).toEqual(['mcp_tool_failed']);
      expect(w.calls.faults).toBe(1);
    });

    it('treats the status the ticket already is in as unchanged before the CLOSED check, even in any spelling', async () => {
      w = world({ category: Some('CLOSED') });

      const view = (await ask(w, { priority: 'LOW', statusId: CURRENT.toUpperCase() })).unwrap();

      expect(w.calls.order).toEqual(['priority']);
      expect(view).toMatchObject({ applied: ['priority'], refused: null });
    });
  });

  describe('tags and fields need the ticket data permission of ADR-0104', () => {
    it('refuses them, before any change is made, when the client or the product does not allow ticket data', async () => {
      w = world({ kinds: [] });

      const view = (await ask(w, { priority: 'LOW', tags: { add: [TAG] } })).unwrap();

      expect(w.calls.kindsFor).toEqual([['claude', PRODUCT]]);
      expect(w.calls.order).toEqual([]); // not even the priority: the call is known to fail
      expect(view).toMatchObject({ applied: [], refused: { change: 'tags', reason: 'data_not_allowed' } });
      expect(w.calls.refunded).toBe(1);
    });

    it('refuses fields the same way, and does not ask for the permission when neither tags nor fields are asked', async () => {
      w = world({ kinds: [] });
      expect((await ask(w, { fields: { plan: 'pro' } })).unwrap().refused).toEqual({ change: 'fields', reason: 'data_not_allowed' });

      const plain = world({ kinds: [] });
      await ask(plain, { priority: 'LOW' });
      expect(plain.calls.kindsFor).toEqual([]);
    });

    it.each([
      ['a file field', 'contract'],
      ['an archived field', 'gone'],
      ['a field the product does not share', 'unknown'],
    ])('refuses %s, naming nothing, before any change is made', async (_name, key) => {
      const view = (await ask(w, { priority: 'LOW', fields: { plan: 'pro', [key]: 'x' } })).unwrap();

      expect(w.calls.order).toEqual([]);
      expect(view).toMatchObject({ applied: [], refused: { change: 'fields', reason: 'not_available' } });
    });

    it('accepts a null to clear a shared field', async () => {
      const view = (await ask(w, { fields: { seats: null } })).unwrap();
      expect(view.applied).toEqual(['fields']);
    });
  });

  describe('stops at the first refusal', () => {
    it('reports what was applied and the change refused, runs nothing after it and rolls nothing back', async () => {
      w = world({ errors: { topic: new TopicNotAvailableError() } });

      const view = (await ask(w, ALL)).unwrap();

      expect(w.calls.order).toEqual(['priority', 'topic']);
      expect(view).toMatchObject({ applied: ['priority'], refused: { change: 'topic', reason: 'not_available' } });
      expect(w.calls).toMatchObject({ consumed: 1, refunded: 0 }); // a change was applied: the unit stays
    });

    it('gives the unit back when the first change is the one refused', async () => {
      w = world({ errors: { priority: new PriorityChangeNotAllowedError() } });

      const view = (await ask(w, ALL)).unwrap();

      expect(view).toMatchObject({ applied: [], refused: { change: 'priority', reason: 'not_allowed' } });
      expect(w.calls.refunded).toBe(1);
    });

    it.each<[string, DomainError, string, Parameters<typeof ask>[1]]>([
      ['a missing ticket', new TicketNotFoundError(), 'not_found', { priority: 'LOW' }],
      ['a change the agent may not make', new AssignmentNotAllowedError(), 'not_allowed', { assigneeId: AGENT2 }],
      ['an agent who cannot be assigned', new AssigneeNotInProductError(), 'not_available', { assigneeId: AGENT2 }],
      ['a tag that is not available', new TagNotAvailableError(), 'not_available', { tags: { add: [TAG] } }],
      ['a value a field refuses', new CustomFieldInvalidError([]), 'not_available', { fields: { plan: 'x' } }],
      ['a ticket that takes no change', new TicketNotModifiableError('CLOSED'), 'blocked', { priority: 'LOW' }],
      ['open dependencies', new TicketHasOpenDependenciesError([]), 'blocked', { statusId: STATUS }],
    ])('says %s with a closed reason', async (_name, error, reason, changes) => {
      const key = Object.keys(changes).includes('priority') ? 'priority' : Object.keys(changes).includes('assigneeId') ? 'assign' : Object.keys(changes).includes('tags') ? 'tags' : Object.keys(changes).includes('fields') ? 'fields' : 'status';
      w = world({ errors: { [key]: error } });

      const view = (await ask(w, changes)).unwrap();

      expect(view.refused?.reason).toBe(reason);
    });

    it('answers unavailable for any refusal it does not know, and logs the closed code of the error, never a value', async () => {
      class Unknown extends Error {}
      w = world({ errors: { priority: Object.assign(new Unknown('secret text'), { code: 'SOMETHING_ELSE' }) } });

      const view = (await ask(w, { priority: 'LOW' })).unwrap();

      expect(view.refused).toEqual({ change: 'priority', reason: 'unavailable' });
      expect(w.logger.warnings).toEqual([{ event: 'mcp_update_ticket_refused', fields: { tenantId: TEST_TENANT_ID, agentId: agent.type === 'AGENT' ? agent.agentId : '', ticketId: TICKET, client: 'claude', change: 'priority', code: 'SOMETHING_ELSE' } }]);
      expect(JSON.stringify(w.logger.warnings)).not.toContain('secret text');
    });
  });

  describe('what the logs carry', () => {
    it('never has a value of the call in a refusal or a fault log', async () => {
      const call = { priority: 'LOW' as const, tags: { add: ['SENTINEL-TAG-7731'] }, fields: { plan: 'SENTINEL-FIELD-7731' } };
      for (const switches of [{ errors: { fields: new CustomFieldInvalidError([]) } }, { errors: { tags: new Error('SENTINEL-ERROR-7731') as never } }, { throws: 'fields' as const }, { categoryThrows: true }]) {
        w = world(switches);
        await ask(w, { ...call, statusId: STATUS }).catch(() => undefined);
        const logged = JSON.stringify([w.logger.warnings, w.logger.errors, w.logger.infos]);
        expect(logged).not.toMatch(/SENTINEL/u);
      }
    });
  });

  describe('a use case that throws', () => {
    it('rethrows it and gives the unit back while nothing was applied', async () => {
      w = world({ throws: 'priority' });

      await expect(ask(w, { priority: 'LOW' })).rejects.toThrow('database down');
      expect(w.calls.refunded).toBe(1);
    });

    it('keeps the unit and reports what was applied when it throws after a change, logging the error name only', async () => {
      w = world({ throws: 'topic' });

      const view = (await ask(w, { priority: 'LOW', topicId: TOPIC })).unwrap();

      expect(view).toMatchObject({ applied: ['priority'], refused: { change: 'topic', reason: 'unavailable' } });
      expect(w.calls.refunded).toBe(0);
      expect(w.calls.faults).toBe(1);
      expect(JSON.stringify(w.logger.errors)).not.toContain('secret text');
      expect(w.logger.errors).toEqual([{ event: 'mcp_tool_failed', fields: expect.objectContaining({ tool: 'update_ticket', outcome: 'error', change: 'topic', errorName: 'Error', ticketId: TICKET }) }]);
    });
  });

  describe('ids of another product', () => {
    it.each<[string, keyof Switches['errors'], DomainError, Parameters<typeof ask>[1]]>([
      ['a topic', 'topic', new TopicNotAvailableError(), { topicId: TOPIC }],
      ['a tag', 'tags', new TagNotAvailableError(), { tags: { add: [TAG] } }],
      ['an assignee', 'assign', new AssigneeNotInProductError(), { assigneeId: AGENT2 }],
      ['a status', 'status', new TransitionNotAllowedError(), { statusId: STATUS }],
      ['a field value', 'fields', new CustomFieldInvalidError([]), { fields: { plan: 'x' } }],
    ])('refuses %s through its use case with nothing applied and the unit given back', async (_name, key, error, changes) => {
      w = world({ errors: { [key]: error } });

      const view = (await ask(w, changes)).unwrap();

      expect(view.applied).toEqual([]);
      expect(view.refused).not.toBeNull();
      expect(w.calls).toMatchObject({ consumed: 1, refunded: 1 });
    });

    it('refuses a field key that is not one of the product before any use case', async () => {
      const view = (await ask(w, { fields: { other: 'x' } })).unwrap();

      expect(view).toMatchObject({ applied: [], refused: { change: 'fields', reason: 'not_available' } });
      expect(w.calls.order).toEqual([]);
      expect(w.calls.refunded).toBe(1);
    });
  });

  describe('the keys, as the pipeline of ADR-0156 §7 runs them', () => {
    it('refuses Slackbot and a token without mcp:edit before anything else', async () => {
      expect((await ask(w, { priority: 'LOW' }, { scopes: undefined, client: 'slackbot' })).unwrapErr()).toEqual({ kind: 'unavailable' });
      expect((await ask(w, { priority: 'LOW' }, { scopes: ['mcp:tickets', 'mcp:reply'] })).unwrapErr()).toEqual({ kind: 'unavailable' });
      expect(w.calls).toMatchObject({ order: [], consumed: 0 });
    });

    it('is over the limit without running anything', async () => {
      w = world({ limitAllowed: false });
      expect((await ask(w, { priority: 'LOW' })).unwrapErr()).toEqual({ kind: 'rate_limited', retryAfterSeconds: 30 });
      expect(w.calls.order).toEqual([]);
    });
  });

  it('lists itself with the keys of «Editar el ticket» of the pipeline', async () => {
    expect(await w.update.listedFor({ actor: agent, client: 'claude', scopes: SCOPES })).toBe(true);
    expect(await w.update.listedFor({ actor: agent, client: 'slackbot', scopes: undefined })).toBe(false);
  });
});
