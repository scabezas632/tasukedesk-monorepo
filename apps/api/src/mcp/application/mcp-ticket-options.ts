import { MCP_CATALOG_TAGS, MCP_OPTIONS_ASSIGNEES, MCP_OPTIONS_STATUSES, MCP_OPTIONS_TEAMS, MCP_OPTIONS_TOPICS, MCP_TAG_NAME_LENGTH } from '@tasuke/contracts';
import type { McpClientSwitch } from '../../installation/application/mcp-clients.js';
import type { ProductMcpActionsSwitch } from '../../products/application/product-mcp-actions.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { cutToCodePoints } from '../../shared/kernel/text-cut.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { GetTicketQuery, TicketView } from '../../ticketing/application/get-ticket.js';
import type { TicketDataReader } from '../../ticketing/application/ports/ticket-data.reader.js';
import type { TicketFactsReader } from '../../ticketing/application/ports/ticket-facts.reader.js';
import type { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import { MCP_TICKETS_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { McpCaller } from './mcp-caller.js';
import type { McpContentAccess } from './mcp-content-access.js';
import { fieldViewsOf } from './mcp-ticket-fields.js';
import type { TicketFieldView } from './mcp-ticket-fields.js';
import type { McpChoice, McpTicketOptionsCatalog } from './ports/mcp-ticket-options-catalog.js';

/** ADR-0156 §2: the four priorities of a ticket (ADR-0020), as ids and names. */
export const MCP_PRIORITY_CHOICES: readonly McpChoice[] = [
  { id: 'LOW', name: 'Low' },
  { id: 'NORMAL', name: 'Normal' },
  { id: 'HIGH', name: 'High' },
  { id: 'URGENT', name: 'Urgent' },
];

/** What `get_ticket_options` tells of one ticket: a group is `null` while the keys of the client or the product do not allow it. */
export interface McpTicketOptionsView {
  readonly ticketId: string;
  readonly productId: string;
  readonly number: string;
  readonly edit: {
    readonly statuses: readonly McpChoice[];
    readonly topics: readonly McpChoice[];
    readonly priorities: readonly McpChoice[];
    readonly assignees: readonly McpChoice[];
  } | null;
  readonly ticketData: { readonly tags: readonly McpChoice[]; readonly moreTags: number; readonly fields: readonly Omit<TicketFieldView, 'operators'>[] } | null;
  readonly escalate: { readonly teams: readonly McpChoice[] } | null;
}

/** `not_found` answers like a ticket nobody has (ADR-0104 §3); `unavailable` is every other refusal of the keys, with no detail. */
export type McpTicketOptionsRefusal = { readonly kind: 'not_found' } | { readonly kind: 'unavailable' };

export interface McpTicketOptionsDeps {
  readonly facts: Pick<TicketFactsReader, 'idOfNumber'>;
  /** `GetTicket`: the panel's own read, which decides whether the agent may see the ticket. */
  readonly tickets: { execute(query: GetTicketQuery): Promise<Result<TicketView, TicketNotFoundError>> };
  readonly clients: Pick<McpClientSwitch, 'actionAllowed'>;
  readonly products: Pick<ProductMcpActionsSwitch, 'allowed' | 'productsAllowing'>;
  readonly access: Pick<McpContentAccess, 'kindsFor'>;
  readonly data: Pick<TicketDataReader, 'catalogOf'>;
  readonly catalog: McpTicketOptionsCatalog;
}

/**
 * ADR-0156 §2, `get_ticket_options`: the ids a write tool takes for one ticket, so a repeated or misspelled name never lands on the wrong status or agent. A read: it
 * counts no unit of the limit and writes nothing. In the order of the write tools: Slackbot has no scopes and is never answered (§9); the keys of the client (any of
 * «Editar el ticket» and «Derivar»); the ticket, found as the agent who asks; the keys of the product, group by group. «Editar el ticket» gives the statuses the
 * workflow lets the ticket move to (never one of the `CLOSED` category), the active topics, the priorities and the agents who can be assigned; with it, the ticket data
 * permission of ADR-0104 (client and product) adds the active tags and the shared fields without file fields; «Derivar» gives the teams it can go to. A ticket in SOLVED
 * or CLOSED, a discarded one, or an agent outside its owner team can be escalated by nobody: an empty list, as the use case would refuse.
 */
export class McpTicketOptions {
  constructor(private readonly deps: McpTicketOptionsDeps) {}

  async execute(query: McpCaller & { readonly number: string }): Promise<Result<McpTicketOptionsView, McpTicketOptionsRefusal>> {
    const { actor, client } = query;
    if (actor.type !== 'AGENT' || client === 'slackbot' || query.scopes === undefined || !query.scopes.includes(MCP_TICKETS_SCOPE)) return Err({ kind: 'unavailable' });
    const clientEdit = await this.deps.clients.actionAllowed(client, 'editTicket');
    const clientEscalate = await this.deps.clients.actionAllowed(client, 'escalate');
    if (!clientEdit && !clientEscalate) return Err({ kind: 'unavailable' });
    const id = await this.deps.facts.idOfNumber(query.number);
    if (id.isNone()) return Err({ kind: 'not_found' });
    const read = await this.deps.tickets.execute({ actor, ticketId: id.unwrap() });
    const ticket = read.isOk() ? read.unwrap() : undefined;
    if (ticket === undefined || ticket.viewer !== 'AGENT') return Err({ kind: 'not_found' });
    const { productId } = ticket;
    const edit = clientEdit && (await this.deps.products.allowed(productId, 'editTicket'));
    const escalate = clientEscalate && (await this.deps.products.allowed(productId, 'escalate'));
    if (!edit && !escalate) return Err({ kind: 'unavailable' });

    const { catalog } = this.deps;
    const view: McpTicketOptionsView = {
      ticketId: ticket.id,
      productId,
      number: ticket.number,
      edit: edit
        ? {
            statuses: (await catalog.reachableStatuses(actor, ticket)).filter((status) => status.category !== StatusCategory.CLOSED).map(({ id: statusId, name }) => ({ id: statusId, name })).slice(0, MCP_OPTIONS_STATUSES),
            topics: (await catalog.activeTopics(actor, productId)).slice(0, MCP_OPTIONS_TOPICS),
            priorities: MCP_PRIORITY_CHOICES,
            assignees: (await catalog.assignableAgents(productId)).slice(0, MCP_OPTIONS_ASSIGNEES),
          }
        : null,
      ticketData: edit && (await this.deps.access.kindsFor(client, productId)).includes('ticketData') ? await this.ticketDataOf(productId) : null,
      escalate: escalate ? { teams: this.mayEscalate(actor, ticket) ? (await catalog.escalationTeams(actor, productId)).slice(0, MCP_OPTIONS_TEAMS) : [] } : null,
    };
    return Ok(view);
  }

  /**
   * ADR-0156 §2, §9: listed when the client has the key of «Editar el ticket» or of «Derivar» and one of the agent's products turned that same group on; never to
   * Slackbot (no scopes). The scopes of a token do not count (the read tool needs only `mcp:tickets`, which every grant has).
   */
  async listedFor(caller: McpCaller): Promise<boolean> {
    const { actor } = caller;
    if (actor.type !== 'AGENT' || caller.scopes === undefined || caller.client === 'slackbot') return false;
    const productIds = actor.memberships.map((membership) => membership.productId);
    for (const group of ['editTicket', 'escalate'] as const) {
      if ((await this.deps.clients.actionAllowed(caller.client, group)) && (await this.deps.products.productsAllowing(group, productIds)).length > 0) return true;
    }
    return false;
  }

  /** The active tags by id and the active shared fields without file fields, within the caps of ADR-0104 §5: what `list_ticket_fields` shows, and the tag ids it does not. */
  private async ticketDataOf(productId: string): Promise<NonNullable<McpTicketOptionsView['ticketData']>> {
    const data = await this.deps.data.catalogOf(productId);
    const tags = data.tags.filter((tag) => !tag.archived);
    return {
      tags: tags.slice(0, MCP_CATALOG_TAGS).map((tag) => ({ id: tag.id, name: cutToCodePoints(tag.name, MCP_TAG_NAME_LENGTH).text })),
      moreTags: Math.max(0, tags.length - MCP_CATALOG_TAGS),
      fields: fieldViewsOf(data).map((field) => ({ key: field.key, label: field.label, type: field.type, options: field.options, moreOptions: field.moreOptions })),
    };
  }

  /** What `EscalateTicket` asks before the target: the ticket takes escalations (not discarded, not SOLVED or CLOSED) and the agent is in the team that owns it. */
  private mayEscalate(actor: McpCaller['actor'], ticket: Extract<TicketView, { viewer: 'AGENT' }>): boolean {
    if (actor.type !== 'AGENT' || ticket.discard !== null) return false;
    if (ticket.statusCategory === StatusCategory.SOLVED || ticket.statusCategory === StatusCategory.CLOSED) return false;
    return actor.teamIds.includes(ticket.ownerTeamId) && actor.memberships.some((membership) => membership.productId === ticket.productId);
  }
}
