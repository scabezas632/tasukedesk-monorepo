import { MCP_TICKET_DATA_SEARCH_FILTERS, MCP_TOOL_ROWS } from '@tasuke/contracts';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { ListTicketsError, ListTicketsQuery, TicketListItem, TicketPage } from '../../ticketing/application/list-tickets.js';
import type { TicketSearchRestriction } from '../../ticketing/application/ports/ticket-search.js';
import type { SearchTicketsError, SearchTicketsQuery, TicketSearchPage } from '../../ticketing/application/search-tickets.js';
import type { TicketDataCatalog, TicketDataReader, TicketDataTag } from '../../ticketing/application/ports/ticket-data.reader.js';
import type { TicketFactsReader } from '../../ticketing/application/ports/ticket-facts.reader.js';
import { CUSTOM_FIELD_FILTER_OPERATORS } from '../../ticketing/domain/ticket-custom-field-filter.js';
import type { CustomFieldFilterOperator } from '../../ticketing/domain/ticket-custom-field-filter.js';
import type { TicketPriority } from '../../ticketing/domain/ticket-vocabulary.js';
import { InvalidTicketQueryError, TicketListNotAllowedError } from '../../ticketing/domain/ticketing.errors.js';
import { MCP_CONVERSATION_SCOPE, MCP_TICKET_DATA_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { TicketFactsView } from './get-ticket-facts.js';
import type { McpContentAccess } from './mcp-content-access.js';
import type { McpCaller } from './mcp-caller.js';

/** The closed filters of `search_tickets` (ADR-0077 §2), already parsed by the tool's schema. The product is named by its ticket prefix (decided 2026-11-09). */
export interface TicketSearchFilters {
  /**
   * ADR-0104 §6: words to search, already trimmed and in NFC by the tool's schema (never with `number`). PERSONAL DATA (ADR-0082 §7): never logged, measured,
   * kept or put in the link to the panel.
   */
  readonly text?: string | undefined;
  readonly product?: string | undefined;
  readonly statusCategories?: readonly StatusCategory[] | undefined;
  readonly assignedToMe?: boolean | undefined;
  readonly number?: string | undefined;
  readonly priorities?: readonly TicketPriority[] | undefined;
  readonly breached?: boolean | undefined;
  readonly slaAtRisk?: boolean | undefined;
  /** ADR-0121 §6: a company by its id or its exact name. */
  readonly company?: string | undefined;
  /** ADR-0121 §6: the exact e-mail of a contact. Personal data: never returned, logged or traced. */
  readonly contactEmail?: string | undefined;
  /** ADR-0104 §6: tag names of the ticket's own (ANY of them), resolved against the product's catalog. Needs the product. */
  readonly tags?: readonly string[] | undefined;
  /** ADR-0104 §6: tag names the ticket's company has in the product (ANY of them). Needs the product. */
  readonly companyTags?: readonly string[] | undefined;
  /** ADR-0104 §6: custom field clauses by key, each with an operator of the inbox and an exact value; every one applies. Needs the product. */
  readonly fields?: readonly { readonly key: string; readonly op: CustomFieldFilterOperator; readonly value: string }[] | undefined;
  /** ADR-0128 §1: the rows of the page, `MCP_TOOL_ROWS` when absent; the tool's schema caps it (50, with or without a text). */
  readonly limit?: number | undefined;
  /** ADR-0128 §1: where the previous page ended, the `nextCursor` it answered; the list's or the search's own, opaque. */
  readonly cursor?: string | undefined;
  /** ADR-0128 §4: ISO 8601 instants with their offset, `from` included and `to` excluded, as the panel list takes them. */
  readonly createdFrom?: string | undefined;
  readonly createdTo?: string | undefined;
  readonly solvedFrom?: string | undefined;
  readonly solvedTo?: string | undefined;
}

/**
 * The ticket data filters of a search, translated into the panel list's own: ids, never names, and the clauses of ADR-0118 §10 (`<fieldId>:<op>:<value>`, whose
 * parser splits at the first two colons only, so a value keeps any colon it has). The panel's address carries the same ids and clauses.
 */
export type TicketDataFilters = Pick<ListTicketsQuery, 'tagIds' | 'companyTagIds' | 'customFields'>;

/** A row of the inbox as facts (ADR-0077 §3): a ticket without its escalations. */
export type TicketRowFactsView = Omit<TicketFactsView, 'escalations' | 'related' | 'moreRelated'>;

export interface TicketSearchView {
  readonly tickets: readonly TicketRowFactsView[];
  /** The product the search was narrowed to, for the link to the panel; `null` without one (and for a prefix that names no product of the agent). */
  readonly productId: string | null;
  /** ADR-0104 §6: the ticket data filters as the list was asked them, for the link «ver todo en el panel»; absent without them. Ids and clauses, never names. */
  readonly ticketData?: TicketDataFilters;
  /**
   * ADR-0128 §2: where the next page begins, `null` on the last one. It is the list's or the search's cursor over the tickets inside the agent's scope: it never says
   * whether the text engine stopped at its cap before the scope (`truncated`, ADR-0104 §6).
   */
  readonly nextCursor: string | null;
}

export interface SearchTicketFactsDeps {
  /** `ListTickets`: the panel's own list, whose scope is the agent's `TicketAccessPolicy` written into the query, so what the agent may not see is never read. */
  readonly tickets: { execute(query: ListTicketsQuery): Promise<Result<TicketPage, ListTicketsError>> };
  readonly facts: TicketFactsReader;
  /** The product of the organization with that exact ticket prefix. */
  readonly products: { idOfPrefix(prefix: string): Promise<Option<string>> };
  /** ADR-0121 §6: the company of the organization with that id, else with that exact name (as the registry's uniqueness compares it); no partial match. */
  readonly companies: { idOf(idOrName: string): Promise<Option<string>> };
  /** ADR-0121 §6: the contact of the organization with that address, normalized as contact resolution does; no partial match. */
  readonly contacts: { idOfEmail(email: string): Promise<Option<string>> };
  /**
   * ADR-0082 §5, ADR-0104 §6: `SearchTickets`, the panel's text search, with the same scope as the list; for a search with a text, with the restriction of the
   * MCP. Its signals of more matches (`truncated`, `nextCursor`) and of a fallback (`degraded`) never reach the answer.
   */
  readonly search: { execute(query: SearchTicketsQuery): Promise<Result<TicketSearchPage, SearchTicketsError>> };
  /** ADR-0104 §7: the two keys of the ticket data, read on every search that names one of its filters, and of the conversation, read on every search with a text. */
  readonly access: Pick<McpContentAccess, 'kindsFor' | 'kindsInAnyOf' | 'productsAllowing'>;
  /** ADR-0104 §6: the catalog the names and keys of the filters are resolved against. */
  readonly data: Pick<TicketDataReader, 'catalogOf'>;
  readonly logger: AppLogger;
}

/** What the list may refuse besides the actor: a search the tool's schema let through and the list did not take (a bug), so the tool answers an error. */
export type SearchTicketFactsError = Exclude<ListTicketsError | SearchTicketsError, TicketListNotAllowedError>;

const NOTHING: TicketSearchView = { tickets: [], productId: null, nextCursor: null };

/** ADR-0128 §1-§2: the refusals of the list that are the assistant's mistake (a cursor of another search, a range that ends before it starts), answered as such. */
const ARGUMENT_FIELDS: ReadonlySet<InvalidTicketQueryError['field']> = new Set(['cursor', 'createdFrom', 'createdTo', 'solvedFrom', 'solvedTo']);
export const isArgumentRefusal = (error: unknown): error is InvalidTicketQueryError => error instanceof InvalidTicketQueryError && ARGUMENT_FIELDS.has(error.field);

export const orNull = (found: Option<string>): string | null => (found.isSome() ? found.unwrap() : null);

/** What makes two tag names the same tag (ADR-0091 §1): letter case, surrounding blanks and the Unicode form of accents do not count. */
const tagNameKey = (name: string): string => name.trim().normalize('NFC').toLowerCase();

/**
 * The ids of the tags so named, every name one of the catalog's (archived ones too: a ticket keeps them); `undefined` when any name is not. The catalog keeps names
 * unique by this same key, but should two tags ever share one, the name matches all of them, never just the first.
 */
function tagIdsNamed(names: readonly string[], tags: readonly TicketDataTag[]): string[] | undefined {
  const byName = new Map<string, string[]>();
  for (const tag of tags) byName.set(tagNameKey(tag.name), [...(byName.get(tagNameKey(tag.name)) ?? []), tag.id]);
  const ids = names.map((name) => byName.get(tagNameKey(name)));
  return ids.every((found): found is string[] => found !== undefined) ? [...new Set(ids.flat())] : undefined;
}

/**
 * The ticket data filters as the panel list asks them; `undefined` when a name or a key is not of the catalog (only fields an integration may receive are), the
 * field is a TEXT (never a filter) or the operator is not one its type takes: the search then answers like one with no matches.
 */
function ticketDataFiltersOf(filters: TicketDataNames, catalog: TicketDataCatalog): TicketDataFilters | undefined {
  const tagIds = filters.tags === undefined ? undefined : tagIdsNamed(filters.tags, catalog.tags);
  const companyTagIds = filters.companyTags === undefined ? undefined : tagIdsNamed(filters.companyTags, catalog.tags);
  if ((filters.tags !== undefined && tagIds === undefined) || (filters.companyTags !== undefined && companyTagIds === undefined)) return undefined;
  const fields = new Map(catalog.fields.map((field) => [field.key, field]));
  const customFields: string[] = [];
  for (const clause of filters.fields ?? []) {
    const field = fields.get(clause.key);
    if (field === undefined || !CUSTOM_FIELD_FILTER_OPERATORS[field.type].includes(clause.op)) return undefined;
    customFields.push(`${field.fieldId}:${clause.op}:${clause.value}`);
  }
  return { ...(tagIds === undefined ? {} : { tagIds }), ...(companyTagIds === undefined ? {} : { companyTagIds }), ...(customFields.length === 0 ? {} : { customFields }) };
}

/** What a call names of the ticket data: tag names of the ticket, tag names of its company and custom field clauses by key (ADR-0104 §6). `search_tickets` and `count_tickets` take the same. */
export type TicketDataNames = Pick<TicketSearchFilters, 'tags' | 'companyTags' | 'fields'>;

export const namesTicketData = (filters: TicketDataNames): boolean => MCP_TICKET_DATA_SEARCH_FILTERS.some((filter) => filters[filter] !== undefined);

/**
 * ADR-0104 §6, in the fixed order of §5 after the policy (the agent's role in the product, `productOf`): the filters need the product, the client's permission and
 * the product's switch (read now) and, through OAuth, `mcp:ticket-data` (the gate already refused a call without it; Slackbot has no scopes). Then the names and
 * keys are resolved against the product's catalog. `undefined` when any of it fails: the call then answers like one with no matches. One rule for every tool that takes
 * the ticket data filters (`search_tickets`, `count_tickets`).
 */
export async function ticketDataFiltersFor(deps: Pick<SearchTicketFactsDeps, 'access' | 'data'>, caller: McpCaller, names: TicketDataNames, productId: string | undefined): Promise<TicketDataFilters | undefined> {
  if (productId === undefined) return undefined;
  if (caller.scopes !== undefined && !caller.scopes.includes(MCP_TICKET_DATA_SCOPE)) return undefined;
  if (!(await deps.access.kindsFor(caller.client, productId)).includes('ticketData')) return undefined;
  return ticketDataFiltersOf(names, await deps.data.catalogOf(productId));
}

/** ADR-0104 §5: whether a caller may be shown the ticket data filters of a tool (`search_tickets`, `count_tickets`): the client may receive the ticket data and one of the agent's products turned it on. */
export async function listsTicketDataTo(access: Pick<McpContentAccess, 'kindsInAnyOf'>, caller: McpCaller): Promise<boolean> {
  const { actor } = caller;
  if (actor.type !== 'AGENT') return false;
  return (await access.kindsInAnyOf(caller.client, actor.memberships.map((membership) => membership.productId))).includes('ticketData');
}

/** The id of the product with that prefix when the agent holds a role in it; `null` otherwise, whether it exists or not: nothing says which products exist. */
export async function productOfPrefix(products: Pick<SearchTicketFactsDeps['products'], 'idOfPrefix'>, actor: Extract<ActorRef, { type: 'AGENT' }>, prefix: string): Promise<string | null> {
  const found = await products.idOfPrefix(prefix);
  if (found.isNone()) return null;
  const id = found.unwrap();
  return actor.memberships.some((membership) => membership.productId === id) ? id : null;
}

/**
 * The `search_tickets` tool of ADR-0077 §2 (`ListTickets`), as the agent who asks: closed filters and, since ADR-0104 §6, a text. The list (or the search) decides
 * what the agent may see, inside the query, so a ticket the agent may not see is simply not a row. A prefix that names no product, and one that names a
 * product the agent has no role in, answer exactly like a search with no matches, without asking the list: nothing says which products exist. A company or a
 * contact e-mail that names nobody answers the same empty list as one without tickets the agent may see (ADR-0121 §6). So does a
 * list that refuses the actor or its scope; any other refusal is returned, logged by its name only. At most `MCP_TOOL_ROWS` rows (the cap of the tool's
 * output schema too), in the panel's default order (`triage`), so the link «ver todo en el panel» opens on the same first rows. It writes nothing.
 * ADR-0104 §6: with the ticket data, tags and custom fields are exact filters too, never free text; the rows stay facts, without tags or fields. With a text, the
 * search is the panel's text search (`SearchTickets`) with the same filters and the restriction of `restrictionOf`, most relevant first; the answer never says
 * whether more tickets match than the rows it has (ADR-0104 §6: `truncated` would reveal volume outside the agent's scope), only the link to the panel.
 */
export class SearchTicketFacts {
  constructor(private readonly deps: SearchTicketFactsDeps) {}

  async execute(query: McpCaller & { readonly filters: TicketSearchFilters }): Promise<Result<TicketSearchView, SearchTicketFactsError>> {
    const { actor, filters } = query;
    if (actor.type !== 'AGENT') return Ok(NOTHING);
    const productId = filters.product === undefined ? undefined : await this.productOf(actor, filters.product);
    if (productId === null) return Ok(NOTHING);
    // ADR-0121 §6, no oracle: a company or an e-mail nobody has answers exactly like one whose tickets the agent may not see, an empty list.
    const empty: TicketSearchView = { tickets: [], productId: productId ?? null, nextCursor: null };
    const companyId = filters.company === undefined ? undefined : orNull(await this.deps.companies.idOf(filters.company));
    if (companyId === null) return Ok(empty);
    const contactId = filters.contactEmail === undefined ? undefined : orNull(await this.deps.contacts.idOfEmail(filters.contactEmail));
    if (contactId === null) return Ok(empty);
    const ticketData = namesTicketData(filters) ? await this.ticketDataOf(query, productId) : {};
    if (ticketData === undefined) return Ok(NOTHING);

    const closed = {
      ...(productId === undefined ? {} : { productId }),
      ...(filters.statusCategories === undefined ? {} : { statusCategories: filters.statusCategories }),
      ...(filters.assignedToMe === true ? { assignees: ['me'] } : {}),
      ...(filters.priorities === undefined ? {} : { priorities: filters.priorities }),
      ...(filters.breached === true ? { breached: true } : {}),
      ...(filters.slaAtRisk === true ? { slaAtRisk: true } : {}),
      ...(companyId === undefined ? {} : { companyId }),
      ...(contactId === undefined ? {} : { contactId }),
      ...ticketData,
      ...(filters.createdFrom === undefined ? {} : { createdFrom: filters.createdFrom }),
      ...(filters.createdTo === undefined ? {} : { createdTo: filters.createdTo }),
      ...(filters.solvedFrom === undefined ? {} : { solvedFrom: filters.solvedFrom }),
      ...(filters.solvedTo === undefined ? {} : { solvedTo: filters.solvedTo }),
    };
    const limit = filters.limit ?? MCP_TOOL_ROWS;
    const paged = { limit, ...(filters.cursor === undefined ? {} : { cursor: filters.cursor }) };
    const listed =
      filters.text === undefined
        ? await this.deps.tickets.execute({ actor, sort: 'triage', ...paged, ...closed, ...(filters.number === undefined ? {} : { number: filters.number }) })
        : await this.deps.search.execute({ actor, text: filters.text, ...paged, ...closed, restriction: await this.restrictionOf(query, productId) });
    if (listed.isErr()) {
      const refused = listed.unwrapErr();
      if (refused instanceof TicketListNotAllowedError) return Ok(NOTHING);
      // ADR-0104 §6: a value that is not of its field's type (a date that is not one) answers like a value nobody has; nothing of it is logged.
      if (refused instanceof InvalidTicketQueryError && refused.field === 'customField' && ticketData.customFields !== undefined) return Ok(NOTHING);
      if (isArgumentRefusal(refused)) return Err(refused); // the assistant's mistake, answered by the tool as one; not a failure to log
      this.deps.logger.error('mcp_ticket_search_failed', { errorName: refused.name });
      return Err(refused);
    }
    const answered = listed.unwrap();
    const rows = await Promise.all(answered.items.slice(0, limit).map((item) => this.rowOf(item)));
    return Ok({
      tickets: rows.filter((row): row is TicketRowFactsView => row !== undefined),
      productId: productId ?? null,
      nextCursor: answered.nextCursor ?? null,
      ...(namesTicketData(filters) ? { ticketData } : {}),
    });
  }

  private ticketDataOf(caller: McpCaller & { readonly filters: TicketSearchFilters }, productId: string | undefined): Promise<TicketDataFilters | undefined> {
    return ticketDataFiltersFor(this.deps, caller, caller.filters, productId);
  }

  /**
   * ADR-0104 §6: what a search with a text may match besides the number, the working subject and the name of the contact (always): the PUBLIC messages of the
   * products searched (the one asked, or every product the agent holds a role in) where the client may receive the conversation and the product turned it on
   * (read now), and, through OAuth, only with `mcp:conversation` (Slackbot has no scopes). Never internal notes, whatever is allowed: the restriction has no way
   * to ask for them. A product the agent sees without a role in it (a tenant administrator) has its tickets searched by their fields only.
   */
  private async restrictionOf(caller: McpCaller, productId: string | undefined): Promise<TicketSearchRestriction> {
    const { actor } = caller;
    const searched = productId === undefined ? (actor.type === 'AGENT' ? actor.memberships.map((membership) => membership.productId) : []) : [productId];
    const mayRead = caller.scopes === undefined || caller.scopes.includes(MCP_CONVERSATION_SCOPE);
    const productIds = mayRead && searched.length > 0 ? await this.deps.access.productsAllowing(caller.client, searched, 'conversation') : [];
    return { messages: { visibility: 'PUBLIC', productIds } };
  }

  /**
   * ADR-0104 §5, «Visibilidad en tools/list»: the ticket data filters are listed when the client may receive the ticket data and one of the agent's products turned it
   * on. The scopes of a token do not count: a client without `mcp:ticket-data` must see them to use them and be answered `403 insufficient_scope`, which asks for it.
   */
  listsTicketDataFor(caller: McpCaller): Promise<boolean> {
    return listsTicketDataTo(this.deps.access, caller);
  }

  private productOf(actor: Extract<ActorRef, { type: 'AGENT' }>, prefix: string): Promise<string | null> {
    return productOfPrefix(this.deps.products, actor, prefix);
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
      sla: item.sla === undefined ? null : { firstResponse: item.sla.firstResponse?.standing ?? null, resolution: item.sla.resolution.standing },
    };
  }
}
