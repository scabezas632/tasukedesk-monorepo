import type { AppLogger } from '../../shared/application/app-logger.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { CountGroupBy, CountTicketsError, CountTicketsQuery, TicketCount, TicketCountGroup, TicketCounts } from '../../ticketing/application/count-tickets.js';
import type { AgentTimeZoneDirectory } from '../../ticketing/application/ports/agent.directory.js';
import type { GroupLabelKeys, GroupLabels, TicketFactsReader } from '../../ticketing/application/ports/ticket-facts.reader.js';
import { CustomFieldFilterNeedsProductError, InvalidTicketQueryError, TicketListNotAllowedError } from '../../ticketing/domain/ticketing.errors.js';
import type { McpCaller } from './mcp-caller.js';
import { isArgumentRefusal, listsTicketDataTo, namesTicketData, orNull, productOfPrefix, ticketDataFiltersFor } from './search-ticket-facts.js';
import type { SearchTicketFactsDeps, TicketDataFilters, TicketSearchFilters } from './search-ticket-facts.js';

/**
 * The closed filters of `count_tickets` (ADR-0128 §3), already parsed by the tool's schema: those of `search_tickets` without what only a page has (the text, the
 * exact number, the size and the cursor), and the group. A text is never counted: the text engine gives no exact count and its cap is read before the agent's scope.
 */
export type TicketCountFilters = Omit<TicketSearchFilters, 'text' | 'number' | 'limit' | 'cursor'> & { readonly groupBy?: CountGroupBy | undefined };

/** A group as the tool answers it: a readable label (`null` when there is none, such as nobody assigned, or the name cannot be found) and, for a period, its start. */
export interface TicketCountGroupView extends TicketCount {
  readonly label: string | null;
  /** The product a status or a topic belongs to, as `product` labels it: their names repeat between products. */
  readonly product?: string | null;
  readonly start?: Date;
}

export interface TicketCountView {
  readonly total: TicketCount;
  /** Only when a group was asked. */
  readonly groups?: readonly TicketCountGroupView[];
  /** The zone the periods were cut in: the agent's own, UTC when they chose none. */
  readonly timeZone: string;
  /** The product the count was narrowed to, for the link to the panel; `null` without one (and for a prefix that names no product of the agent). */
  readonly productId: string | null;
  /** ADR-0104 §6: the ticket data filters as the list was asked them, for the link «ver todo en el panel»; absent without them. Ids and clauses, never names. */
  readonly ticketData?: TicketDataFilters;
}

export interface CountTicketFactsDeps extends Pick<SearchTicketFactsDeps, 'products' | 'companies' | 'contacts' | 'access' | 'data' | 'logger'> {
  /** `CountTickets`: the exact counts with the list's scope and filters, so what the agent may not see is never counted. */
  readonly counts: { execute(query: CountTicketsQuery): Promise<Result<TicketCounts, CountTicketsError>> };
  /** The labels of the groups, read once for the whole answer. */
  readonly facts: Pick<TicketFactsReader, 'labelsOf'>;
  /** The time zone the agent chose (ADR-0102 §6), which the periods are cut in (ADR-0128 §4). */
  readonly agents: AgentTimeZoneDirectory;
  readonly logger: AppLogger;
}

/** What the count refuses besides the actor: arguments the tool's schema let through (the assistant's mistake, `isArgumentRefusal`) or a bug, so the tool answers an error. */
export type CountTicketFactsError = Exclude<CountTicketsError, TicketListNotAllowedError>;

/**
 * An id no ticket has (a company nobody has): a count narrowed to it holds nothing, whatever the group. A name that must answer like «no matches» (ADR-0121 §6) is
 * asked as this, so a count by priority, by assignee or by week keeps its usual shape and says nothing of who exists.
 */
const NOBODY = '00000000-0000-7000-8000-000000000000';

const none = (timeZone: string, productId: string | null): TicketCountView => ({ total: { count: 0, capped: false }, timeZone, productId });

/** A product as the rows name it: its ticket prefix, which filters by it, and its name. */
const productLabelOf = (product: { readonly prefix: string; readonly name: string } | undefined): string | null => (product === undefined ? null : `${product.prefix} - ${product.name}`);

/**
 * The `count_tickets` tool of ADR-0128 §3 (`CountTickets`), as the agent who asks: the closed filters of `search_tickets` without a text or a number, and an optional
 * group by a dimension or by period. The count decides what the agent may see, inside the query, so a ticket the agent may not see is simply not counted. A prefix that
 * names no product, or one the agent has no role in, a company or an e-mail nobody has, and a ticket data filter the agent may not use answer exactly like a count with
 * no matches (ADR-0121 §6, ADR-0104 §6): nothing says what exists. Any other refusal is returned, logged by its name only. The periods are cut in the agent's own time
 * zone; the groups are labelled as the rows are (a product by its prefix and name, a status, a topic or an agent by its name), never with an e-mail. It writes nothing.
 */
export class CountTicketFacts {
  constructor(private readonly deps: CountTicketFactsDeps) {}

  async execute(query: McpCaller & { readonly filters: TicketCountFilters }): Promise<Result<TicketCountView, CountTicketFactsError>> {
    const { actor, filters } = query;
    if (actor.type !== 'AGENT') return Ok(none('UTC', null));
    const timeZone = (await this.deps.agents.timeZoneOf(actor.agentId)).unwrapOr('UTC');
    const productId = filters.product === undefined ? undefined : await productOfPrefix(this.deps.products, actor, filters.product);
    if (productId === null) return Ok(none(timeZone, null));
    // ADR-0121 §6, no oracle: a company or an e-mail nobody has counts like one whose tickets the agent may not see: nothing, with the usual shape.
    const companyId = filters.company === undefined ? undefined : orNull(await this.deps.companies.idOf(filters.company));
    const contactId = filters.contactEmail === undefined ? undefined : orNull(await this.deps.contacts.idOfEmail(filters.contactEmail));
    const nobody = companyId === null || contactId === null;
    const ticketData = namesTicketData(filters) ? await ticketDataFiltersFor(this.deps, query, filters, productId) : {};
    if (ticketData === undefined) return Ok(none(timeZone, null));

    const closed = {
      ...(productId === undefined ? {} : { productId }),
      ...(filters.statusCategories === undefined ? {} : { statusCategories: filters.statusCategories }),
      ...(filters.assignedToMe === true ? { assignees: ['me'] } : {}),
      ...(filters.priorities === undefined ? {} : { priorities: filters.priorities }),
      ...(filters.breached === true ? { breached: true } : {}),
      ...(filters.slaAtRisk === true ? { slaAtRisk: true } : {}),
      ...(nobody ? { companyId: NOBODY } : { ...(companyId === undefined ? {} : { companyId }), ...(contactId === undefined ? {} : { contactId }) }),
      ...ticketData,
      ...(filters.createdFrom === undefined ? {} : { createdFrom: filters.createdFrom }),
      ...(filters.createdTo === undefined ? {} : { createdTo: filters.createdTo }),
      ...(filters.solvedFrom === undefined ? {} : { solvedFrom: filters.solvedFrom }),
      ...(filters.solvedTo === undefined ? {} : { solvedTo: filters.solvedTo }),
    };
    const counted = await this.deps.counts.execute({ actor, timeZone, ...(filters.groupBy === undefined ? {} : { groupBy: filters.groupBy }), ...closed });
    if (counted.isErr()) {
      const refused = counted.unwrapErr();
      if (refused instanceof TicketListNotAllowedError) return Ok(none(timeZone, null));
      // ADR-0104 §6: a value that is not of its field's type (a date that is not one) counts like a value nobody has; nothing of it is logged.
      if (refused instanceof InvalidTicketQueryError && refused.field === 'customField' && ticketData.customFields !== undefined) return Ok(none(timeZone, productId ?? null));
      if (isArgumentRefusal(refused)) return Err(refused); // the assistant's mistake, answered by the tool as one; not a failure to log
      this.deps.logger.error('mcp_ticket_count_failed', { errorName: refused.name });
      return Err(refused);
    }
    const answered = counted.unwrap();
    return Ok({
      total: answered.total,
      ...(answered.groups === undefined || filters.groupBy === undefined ? {} : { groups: await this.labelled(filters.groupBy, answered.groups) }),
      timeZone: answered.timeZone,
      productId: productId ?? null,
      ...(namesTicketData(filters) ? { ticketData } : {}),
    });
  }

  /** ADR-0104 §5, «Visibilidad en tools/list»: the ticket data filters are listed when the client may receive the ticket data and one of the agent's products turned it on, as in `search_tickets`. */
  listsTicketDataFor(caller: McpCaller): Promise<boolean> {
    return listsTicketDataTo(this.deps.access, caller);
  }

  /** The groups with their labels, read in one batch for every id of the answer. */
  private async labelled(groupBy: CountGroupBy, groups: readonly TicketCountGroup[]): Promise<readonly TicketCountGroupView[]> {
    const counts = (group: TicketCountGroup): TicketCount => ({ count: group.count, capped: group.capped });
    if (groupBy === 'statusCategory' || groupBy === 'priority') return groups.map((group) => ({ label: group.key, ...counts(group) }));
    if (groupBy === 'createdWeek' || groupBy === 'createdMonth' || groupBy === 'solvedWeek' || groupBy === 'solvedMonth') {
      return groups.map((group) => ({ label: group.key, ...(group.start === undefined ? {} : { start: group.start }), ...counts(group) }));
    }
    const named = <T>(group: TicketCountGroup, pick: (key: string) => T | undefined): T | null => (group.key === null ? null : (pick(group.key) ?? null));
    const productIds = groups.flatMap((group) => (groupBy === 'product' && group.key !== null ? [group.key] : groupBy === 'status' || groupBy === 'topic' ? (group.productId === null ? [] : [group.productId]) : []));
    const keys: GroupLabelKeys = {
      productIds,
      ...(groupBy === 'status' ? { statuses: groups.flatMap((group) => (group.key === null || group.productId === null ? [] : [{ productId: group.productId, statusId: group.key }])) } : {}),
      ...(groupBy === 'topic' ? { topics: groups.flatMap((group) => (group.key === null || group.productId === null ? [] : [{ productId: group.productId, topicId: group.key }])) } : {}),
      ...(groupBy === 'assignee' ? { agentIds: groups.flatMap((group) => (group.key === null ? [] : [group.key])) } : {}),
    };
    const labels: GroupLabels = await this.deps.facts.labelsOf(keys);
    return groups.map((group) => {
      const product = group.productId === null ? null : productLabelOf(labels.products.get(group.productId));
      switch (groupBy) {
        case 'product':
          return { label: productLabelOf(named(group, (key) => labels.products.get(key)) ?? undefined), ...counts(group) };
        case 'status':
          return { label: named(group, (key) => labels.statuses.get(key)), product, ...counts(group) };
        case 'topic':
          return { label: named(group, (key) => labels.topics.get(key)), product, ...counts(group) };
        default:
          return { label: named(group, (key) => labels.agents.get(key)), ...counts(group) };
      }
    });
  }
}

