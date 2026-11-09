import { MCP_TOOL_ROWS } from '@tasuke/contracts';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { ListTicketsError, ListTicketsQuery, TicketListItem, TicketPage } from '../../ticketing/application/list-tickets.js';
import type { TicketFactsReader } from '../../ticketing/application/ports/ticket-facts.reader.js';
import type { TicketPriority } from '../../ticketing/domain/ticket-vocabulary.js';
import { TicketListNotAllowedError } from '../../ticketing/domain/ticketing.errors.js';
import type { TicketFactsView } from './get-ticket-facts.js';

/** The closed filters of `search_tickets` (ADR-0077 §2), already parsed by the tool's schema. The product is named by its ticket prefix (decided 2026-11-09). */
export interface TicketSearchFilters {
  readonly product?: string | undefined;
  readonly statusCategories?: readonly StatusCategory[] | undefined;
  readonly assignedToMe?: boolean | undefined;
  readonly number?: string | undefined;
  readonly priorities?: readonly TicketPriority[] | undefined;
  readonly breached?: boolean | undefined;
  readonly slaAtRisk?: boolean | undefined;
}

/** A row of the inbox as facts (ADR-0077 §3): a ticket without its escalations. */
export type TicketRowFactsView = Omit<TicketFactsView, 'escalations'>;

export interface TicketSearchView {
  readonly tickets: readonly TicketRowFactsView[];
  /** The product the search was narrowed to, for the link to the panel; `null` without one (and for a prefix that names no product of the agent). */
  readonly productId: string | null;
}

export interface SearchTicketFactsDeps {
  /** `ListTickets`: the panel's own list, whose scope is the agent's `TicketAccessPolicy` written into the query, so what the agent may not see is never read. */
  readonly tickets: { execute(query: ListTicketsQuery): Promise<Result<TicketPage, ListTicketsError>> };
  readonly facts: TicketFactsReader;
  /** The product of the organization with that exact ticket prefix. */
  readonly products: { idOfPrefix(prefix: string): Promise<Option<string>> };
  readonly logger: AppLogger;
}

/** What the list may refuse besides the actor: a search the tool's schema let through and the list did not take (a bug), so the tool answers an error. */
export type SearchTicketFactsError = Exclude<ListTicketsError, TicketListNotAllowedError>;

const NOTHING: TicketSearchView = { tickets: [], productId: null };

/**
 * The `search_tickets` tool of ADR-0077 §2 (`ListTickets`), as the agent who asks: «buscar» is filtering with closed filters, never text. The list decides
 * what the agent may see, inside the query, so a ticket the agent may not see is simply not a row. A prefix that names no product, and one that names a
 * product the agent has no role in, answer exactly like a search with no matches, without asking the list: nothing says which products exist. So does a
 * list that refuses the actor or its scope; any other refusal is returned, logged by its name only. At most `MCP_TOOL_ROWS` rows (the cap of the tool's
 * output schema too), in the panel's default order (`triage`), so the link «ver todo en el panel» opens on the same first rows. It writes nothing.
 */
export class SearchTicketFacts {
  constructor(private readonly deps: SearchTicketFactsDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly filters: TicketSearchFilters }): Promise<Result<TicketSearchView, SearchTicketFactsError>> {
    const { actor, filters } = query;
    if (actor.type !== 'AGENT') return Ok(NOTHING);
    const productId = filters.product === undefined ? undefined : await this.productOf(actor, filters.product);
    if (productId === null) return Ok(NOTHING);

    const listed = await this.deps.tickets.execute({
      actor,
      sort: 'triage',
      limit: MCP_TOOL_ROWS,
      ...(productId === undefined ? {} : { productId }),
      ...(filters.statusCategories === undefined ? {} : { statusCategories: filters.statusCategories }),
      ...(filters.assignedToMe === true ? { assignees: ['me'] } : {}),
      ...(filters.number === undefined ? {} : { number: filters.number }),
      ...(filters.priorities === undefined ? {} : { priorities: filters.priorities }),
      ...(filters.breached === true ? { breached: true } : {}),
      ...(filters.slaAtRisk === true ? { slaAtRisk: true } : {}),
    });
    if (listed.isErr()) {
      const refused = listed.unwrapErr();
      if (refused instanceof TicketListNotAllowedError) return Ok(NOTHING);
      this.deps.logger.error('mcp_ticket_search_failed', { errorName: refused.name });
      return Err(refused);
    }
    const rows = await Promise.all(listed.unwrap().items.slice(0, MCP_TOOL_ROWS).map((item) => this.rowOf(item)));
    return Ok({ tickets: rows.filter((row): row is TicketRowFactsView => row !== undefined), productId: productId ?? null });
  }

  /** The id of the product with that prefix when the agent holds a role in it; `null` otherwise, whether it exists or not. */
  private async productOf(actor: Extract<ActorRef, { type: 'AGENT' }>, prefix: string): Promise<string | null> {
    const found = await this.deps.products.idOfPrefix(prefix);
    if (found.isNone()) return null;
    const id = found.unwrap();
    return actor.memberships.some((membership) => membership.productId === id) ? id : null;
  }

  /** The row as facts; `undefined` when the ticket is gone between the list and its facts. */
  private async rowOf(item: TicketListItem): Promise<TicketRowFactsView | undefined> {
    const found = await this.deps.facts.factsOf(item.id);
    if (found.isNone()) return undefined;
    const facts = found.unwrap();
    return {
      ticketId: item.id,
      productId: item.productId,
      number: item.number,
      productName: facts.productName,
      subject: facts.subject,
      contactName: facts.contactName,
      companyName: facts.companyName,
      statusName: facts.statusName,
      statusCategory: item.statusCategory,
      priority: item.priority,
      topicName: facts.topicName,
      assigneeName: facts.assigneeName,
      sla: item.sla === undefined ? null : { firstResponse: item.sla.firstResponse.standing, resolution: item.sla.resolution.standing },
    };
  }
}
