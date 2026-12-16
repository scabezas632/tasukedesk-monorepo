import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { AgentTicketView } from '../../../ticketing/application/get-ticket.js';
import { WorkflowVersionNotFoundError } from '../../../products/domain/workflow.errors.js';
import type { StatusSnapshot } from '../../../products/domain/status-catalog.js';
import type { TopicRow } from '../../../products/application/ports/topic.reader.js';
import type { TeamRow } from '../../../products/application/ports/team.reader.js';
import type { WorkflowTransitionRow } from '../../../products/application/ports/workflow.reader.js';
import { UseCaseTicketOptionsCatalog } from '../use-case-ticket-options-catalog.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const TEAM = '00000000-0000-7000-8000-0000000000c1';
const ME = '00000000-0000-7000-8000-0000000000a1';
const OPEN = 's-open';
const actorOf = (role: ProductRole, teamIds: readonly string[] = [TEAM]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ME, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds });
const ticketOf = (change: Partial<AgentTicketView> = {}): AgentTicketView => ({ viewer: 'AGENT', id: 't1', productId: PRODUCT, statusId: OPEN, workflowVersion: 2, assigneeId: null, ...change }) as unknown as AgentTicketView;

const statuses: StatusSnapshot[] = [
  { id: OPEN, name: 'Open', category: 'OPEN', archived: false, syncRole: null },
  { id: 's-wait', name: 'Waiting', category: 'WAITING_CUSTOMER', archived: false, syncRole: null },
  { id: 's-solved', name: 'Solved', category: 'SOLVED', archived: false, syncRole: null },
  { id: 's-closed', name: 'Closed', category: 'CLOSED', archived: false, syncRole: null },
  { id: 's-old', name: 'Old', category: 'OPEN', archived: true, syncRole: null },
];
const edge = (to: string, change: Partial<WorkflowTransitionRow['conditions']> = {}, from = OPEN): WorkflowTransitionRow => ({ fromStatusId: from, toStatusId: to, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [], ...change }, validators: [] });
const transitions: WorkflowTransitionRow[] = [
  edge('s-wait'),
  edge('s-solved', { minimumRole: 'SUPERVISOR' }),
  edge('s-closed'),
  edge('s-old'),
  edge('s-wait', {}, 's-solved'), // from another status
  edge('s-unknown'),
];

interface Pages<T> {
  rows: readonly T[];
  size: number;
}
function build(extra: { topics?: Pages<TopicRow>; teams?: Pages<TeamRow>; members?: { id: string; name: string }[]; roles?: Record<string, ProductRole>; catalogFails?: boolean; statuses?: StatusSnapshot[]; workflowFails?: boolean } = {}) {
  const asked = { workflowNumbers: [] as string[], topicCursors: [] as (string | undefined)[], teamCursors: [] as (string | undefined)[] };
  const page = <T extends { id: string }>(source: Pages<T> | undefined, cursors: (string | undefined)[]) => ({
    execute: (query: { cursor?: string }) => {
      cursors.push(query.cursor);
      const rows = source?.rows ?? [];
      const start = query.cursor === undefined ? 0 : Number(query.cursor);
      const items = rows.slice(start, start + (source?.size ?? 100));
      const next = start + items.length;
      return Promise.resolve(Ok({ items, nextCursor: next < rows.length ? String(next) : null }));
    },
  });
  const catalog = new UseCaseTicketOptionsCatalog({
    statuses: { execute: () => Promise.resolve(extra.catalogFails ? Err(new Error('no') as never) : Ok({ productId: PRODUCT, defaultNewStatusId: OPEN, statuses: extra.statuses ?? statuses })) },
    workflows: { execute: (query) => { asked.workflowNumbers.push(query.number); return Promise.resolve(extra.workflowFails ? Err(new WorkflowVersionNotFoundError()) : Ok({ id: 'w', productId: PRODUCT, number: 2, publishedAt: new Date(), transitions })); } },
    topics: page(extra.topics, asked.topicCursors),
    teams: page(extra.teams, asked.teamCursors),
    members: { listWithRole: () => Promise.resolve(extra.members ?? []) },
    roles: { roleIn: (agentId) => Promise.resolve(extra.roles?.[agentId] === undefined ? None : Some(extra.roles[agentId])) },
  });
  return { catalog, asked };
}

const topic = (id: string, name: string, parentTopicId: string | null, archived = false): TopicRow => ({ id, productId: PRODUCT, parentTopicId, depth: parentTopicId === null ? 1 : 2, name, archived });
const team = (id: string, name: string, level: number): TeamRow => ({ id, productId: PRODUCT, name, level, helpDesk: level === 1, memberIds: [] });

/** ADR-0156 §2: the configuration of the product as the panel reads it, as the agent of the call. */
describe('UseCaseTicketOptionsCatalog', () => {
  describe('reachableStatuses', () => {
    it('lists the active statuses the version of the ticket lets it move to from where it is, for the edges the agent meets, CLOSED ones included for the tool to leave out', async () => {
      const { catalog, asked } = build();

      const reachable = await catalog.reachableStatuses(actorOf('AGENT'), ticketOf());

      expect(reachable).toEqual([
        { id: 's-wait', name: 'Waiting', category: 'WAITING_CUSTOMER' },
        { id: 's-closed', name: 'Closed', category: 'CLOSED' },
      ]);
      expect(asked.workflowNumbers).toEqual(['2']); // the version the ticket runs on, not the newest
    });

    it('adds the edges a higher role opens', async () => {
      const { catalog } = build();
      expect((await catalog.reachableStatuses(actorOf('SUPERVISOR'), ticketOf())).map((status) => status.id)).toEqual(['s-wait', 's-solved', 's-closed']);
    });

    it('asks for the assignee and the teams of an edge when it names them', async () => {
      const guarded = new UseCaseTicketOptionsCatalog({
        statuses: { execute: () => Promise.resolve(Ok({ productId: PRODUCT, defaultNewStatusId: OPEN, statuses })) },
        workflows: { execute: () => Promise.resolve(Ok({ id: 'w', productId: PRODUCT, number: 2, publishedAt: new Date(), transitions: [edge('s-wait', { assigneeOnly: true }), edge('s-solved', { teamIds: ['other-team'] })] })) },
        topics: { execute: () => Promise.resolve(Ok({ items: [], nextCursor: null })) },
        teams: { execute: () => Promise.resolve(Ok({ items: [], nextCursor: null })) },
        members: { listWithRole: () => Promise.resolve([]) },
        roles: { roleIn: () => Promise.resolve(None) },
      });

      expect(await guarded.reachableStatuses(actorOf('AGENT'), ticketOf())).toEqual([]);
      expect((await guarded.reachableStatuses(actorOf('AGENT'), ticketOf({ assigneeId: ME }))).map((status) => status.id)).toEqual(['s-wait']);
      expect((await guarded.reachableStatuses(actorOf('AGENT', ['other-team']), ticketOf())).map((status) => status.id)).toEqual(['s-solved']);
    });

    it('lists none when the version or the catalog cannot be read', async () => {
      expect(await build({ workflowFails: true }).catalog.reachableStatuses(actorOf('AGENT'), ticketOf())).toEqual([]);
      expect(await build({ catalogFails: true }).catalog.reachableStatuses(actorOf('AGENT'), ticketOf())).toEqual([]);
    });
  });

  describe('statusCategoryOf', () => {
    it('answers the category of a status of the product, archived or not, and none for another id', async () => {
      const { catalog } = build();
      expect((await catalog.statusCategoryOf(actorOf('AGENT'), PRODUCT, 's-closed')).unwrap()).toBe('CLOSED');
      expect((await catalog.statusCategoryOf(actorOf('AGENT'), PRODUCT, 's-old')).unwrap()).toBe('OPEN');
      expect((await catalog.statusCategoryOf(actorOf('AGENT'), PRODUCT, 'nope')).isNone()).toBe(true);
      expect((await build({ catalogFails: true }).catalog.statusCategoryOf(actorOf('AGENT'), PRODUCT, 's-closed')).isNone()).toBe(true);
    });
  });

  describe('statusCategoryOf with another spelling of an id', () => {
    it('matches an uppercase id of a UUID status to the same status', async () => {
      const id = '00000000-0000-7000-8000-0000000000ab';
      const closed: StatusSnapshot = { id, name: 'Closed', category: 'CLOSED', archived: false, syncRole: null };
      const { catalog } = build({ statuses: [closed] });

      expect((await catalog.statusCategoryOf(actorOf('AGENT'), PRODUCT, id.toUpperCase())).unwrap()).toBe('CLOSED');
    });
  });

  describe('activeTopics', () => {
    it('sorts by code point, the same in every environment, with the id as the tie-break', async () => {
      const rows = [topic('b', 'zeta', null), topic('a2', 'Alpha', null), topic('a1', 'Alpha', null), topic('c', 'Ábaco', null), topic('d', 'beta', null)];
      const { catalog } = build({ topics: { rows, size: 100 } });

      expect((await catalog.activeTopics(actorOf('AGENT'), PRODUCT)).map((choice) => choice.id)).toEqual(['a1', 'a2', 'd', 'b', 'c']);
    });

    it('names each active topic by its path in the tree, leaves archived ones out and reads every page', async () => {
      const rows = [topic('tp3', 'Refunds', 'tp1'), topic('tp2', 'Old', null, true), topic('tp1', 'Billing', null), topic('tp4', 'Legacy', 'tp2')];
      const { catalog, asked } = build({ topics: { rows, size: 2 } });

      expect(await catalog.activeTopics(actorOf('AGENT'), PRODUCT)).toEqual([
        { id: 'tp1', name: 'Billing' },
        { id: 'tp3', name: 'Billing / Refunds' },
        { id: 'tp4', name: 'Old / Legacy' },
      ]);
      expect(asked.topicCursors).toEqual([undefined, '2']);
    });
  });

  describe('assignableAgents', () => {
    it('lists the agents of the product that are active with at least AGENT, by display name, and nobody else', async () => {
      const { catalog } = build({
        members: [{ id: 'a1', name: 'Ada' }, { id: 'a2', name: 'Viewer Vic' }, { id: 'a3', name: 'Inactive Ian' }, { id: 'a4', name: 'Grace' }],
        roles: { a1: 'AGENT', a2: 'VIEWER', a4: 'SUPERVISOR' },
      });

      expect(await catalog.assignableAgents(PRODUCT)).toEqual([{ id: 'a1', name: 'Ada' }, { id: 'a4', name: 'Grace' }]);
    });
  });

  describe('escalationTeams', () => {
    it('lists the teams of level 2 or more, never the help desk, across pages', async () => {
      const rows = [team('tm1', 'Help desk', 1), team('tm2', 'Billing L2', 2), team('tm3', 'Engineering', 3)];
      const { catalog, asked } = build({ teams: { rows, size: 2 } });

      expect(await catalog.escalationTeams(actorOf('AGENT'), PRODUCT)).toEqual([{ id: 'tm2', name: 'Billing L2' }, { id: 'tm3', name: 'Engineering' }]);
      expect(asked.teamCursors).toEqual([undefined, '2']);
    });
  });
});
