import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { GetStatusCatalog } from '../../products/application/get-status-catalog.js';
import type { GetWorkflowVersion } from '../../products/application/get-workflow-version.js';
import type { ListTeams } from '../../products/application/list-teams.js';
import type { ListTopics } from '../../products/application/list-topics.js';
import type { ProductMemberReader } from '../../products/application/ports/product-member.reader.js';
import type { TopicRow } from '../../products/application/ports/topic.reader.js';
import { hasAtLeast } from '../../shared/kernel/actor-ref.js';
import type { ActorRef, ProductRole } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { AgentTicketView } from '../../ticketing/application/get-ticket.js';
import type { McpChoice, McpStatusOption, McpTicketOptionsCatalog } from '../application/ports/mcp-ticket-options-catalog.js';

/** The pages read of a list at most: a product has a few hundred topics and a handful of teams (ADR-0042), so the cap is a guard, never a limit people meet. */
const MAX_PAGES = 20;

export interface UseCaseTicketOptionsCatalogDeps {
  readonly statuses: Pick<GetStatusCatalog, 'execute'>;
  readonly workflows: Pick<GetWorkflowVersion, 'execute'>;
  readonly topics: Pick<ListTopics, 'execute'>;
  readonly teams: Pick<ListTeams, 'execute'>;
  /** The agents that hold a role in a product (any role, active or not), and what `AssignTicket` asks to accept one: the role of an active agent. */
  readonly members: Pick<ProductMemberReader, 'listWithRole'>;
  readonly roles: { roleIn(agentId: string, productId: string): Promise<Option<ProductRole>> };
}

/**
 * ADR-0156 §2: the configuration of a ticket's product as the panel reads it, through the panel's own read use cases and as the agent of the call (they refuse a caller
 * without a role in the product, and a list that is refused answers empty). Statuses follow the VERSION of the workflow the ticket runs on from the status it is in
 * (ADR-0027), with the conditions of each edge evaluated as `TransitionTicket` evaluates them (role, assignee, teams); an archived status is not offered, as the use case
 * refuses it. The validators of an edge (open escalations, dependencies) are the use case's to refuse at the call.
 */
export class UseCaseTicketOptionsCatalog implements McpTicketOptionsCatalog {
  constructor(private readonly deps: UseCaseTicketOptionsCatalogDeps) {}

  async reachableStatuses(actor: ActorRef, ticket: AgentTicketView): Promise<readonly McpStatusOption[]> {
    if (actor.type !== 'AGENT') return [];
    const [catalog, version] = await Promise.all([
      this.deps.statuses.execute({ actor, productId: ticket.productId }),
      this.deps.workflows.execute({ actor, productId: ticket.productId, number: String(ticket.workflowVersion) }),
    ]);
    if (catalog.isErr() || version.isErr()) return [];
    const role = actor.memberships.find((membership) => membership.productId === ticket.productId)?.role;
    const byId = new Map(catalog.unwrap().statuses.map((status) => [status.id, status]));
    const seen = new Set<string>();
    const reachable: McpStatusOption[] = [];
    for (const edge of version.unwrap().transitions) {
      const { conditions } = edge;
      if (edge.fromStatusId !== ticket.statusId || seen.has(edge.toStatusId)) continue;
      if (conditions.minimumRole !== null && (role === undefined || !hasAtLeast(role, conditions.minimumRole))) continue;
      if (conditions.assigneeOnly && ticket.assigneeId !== actor.agentId) continue;
      if (conditions.teamIds.length > 0 && !conditions.teamIds.some((teamId) => actor.teamIds.includes(teamId))) continue;
      const target = byId.get(edge.toStatusId);
      if (target === undefined || target.archived) continue;
      seen.add(target.id);
      reachable.push({ id: target.id, name: target.name, category: target.category });
    }
    return reachable;
  }

  async statusCategoryOf(actor: ActorRef, productId: string, statusId: string): Promise<Option<StatusCategory>> {
    const catalog = await this.deps.statuses.execute({ actor, productId });
    const wanted = canonicalUuid(statusId) ?? statusId; // another spelling of an id is the same status
    const status = catalog.isOk() ? catalog.unwrap().statuses.find((candidate) => (canonicalUuid(candidate.id) ?? candidate.id) === wanted) : undefined;
    return status === undefined ? None : Some(status.category);
  }

  async activeTopics(actor: ActorRef, productId: string): Promise<readonly McpChoice[]> {
    const rows: TopicRow[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const read = await this.deps.topics.execute({ actor, productId, limit: 100, ...(cursor === undefined ? {} : { cursor }) });
      if (read.isErr()) return [];
      const { items, nextCursor } = read.unwrap();
      rows.push(...items);
      if (nextCursor === null) break;
      cursor = nextCursor;
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    const pathOf = (row: TopicRow): string => {
      const names = [row.name];
      for (let parent = row.parentTopicId === null ? undefined : byId.get(row.parentTopicId); parent !== undefined && names.length < 4; parent = parent.parentTopicId === null ? undefined : byId.get(parent.parentTopicId)) names.unshift(parent.name);
      return names.join(' / ');
    };
    return rows
      .filter((row) => !row.archived)
      .map((row) => ({ id: row.id, name: pathOf(row) }))
      .sort((a, b) => compareCodePoints(a.name, b.name) || compareCodePoints(a.id, b.id));
  }

  async assignableAgents(productId: string): Promise<readonly McpChoice[]> {
    const members = await this.deps.members.listWithRole(productId);
    const roles = await Promise.all(members.map((member) => this.deps.roles.roleIn(member.id, productId))); // `None` for an inactive agent, as `AssignTicket` reads it
    return members.filter((_member, at) => roles[at]?.map((role) => hasAtLeast(role, 'AGENT')).unwrapOr(false) === true).map((member) => ({ id: member.id, name: member.name }));
  }

  async escalationTeams(actor: ActorRef, productId: string): Promise<readonly McpChoice[]> {
    const teams: McpChoice[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const read = await this.deps.teams.execute({ actor, productId, limit: 100, ...(cursor === undefined ? {} : { cursor }) });
      if (read.isErr()) return [];
      const { items, nextCursor } = read.unwrap();
      teams.push(...items.filter((team) => team.level >= 2).map((team) => ({ id: team.id, name: team.name })));
      if (nextCursor === null) break;
      cursor = nextCursor;
    }
    return teams;
  }
}

/** A locale-free order, the same in every environment: by code point, as `Array.prototype.sort` compares strings. */
const compareCodePoints = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
