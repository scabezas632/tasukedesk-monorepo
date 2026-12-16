import { MCP_CATALOG_FIELDS, MCP_CATALOG_OPTIONS, MCP_CATALOG_TAGS, MCP_FIELD_LABEL_LENGTH, MCP_FIELD_OPTIONS, MCP_OPTION_LABEL_LENGTH, MCP_TAG_NAME_LENGTH } from '@tasuke/contracts';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { cutToCodePoints } from '../../shared/kernel/text-cut.js';
import type { TicketDataCatalog, TicketDataReader } from '../../ticketing/application/ports/ticket-data.reader.js';
import { CUSTOM_FIELD_FILTER_OPERATORS } from '../../ticketing/domain/ticket-custom-field-filter.js';
import type { CustomFieldFilterOperator } from '../../ticketing/domain/ticket-custom-field-filter.js';
import type { CustomFieldDefinitionType } from '../../ticketing/domain/ticket-custom-fields.js';
import { MCP_TICKET_DATA_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { McpContentAccess } from './mcp-content-access.js';
import type { McpCaller } from './mcp-caller.js';

/** The OAuth scopes of `list_ticket_fields`: the ticket data's (ADR-0104 §5). */
export const TICKET_FIELDS_SCOPES: readonly string[] = [MCP_TICKET_DATA_SCOPE];

/** ADR-0104 §5: one active field shared with integrations, with the operators it takes as a filter and, for a STATIC one, its options within the caps. */
export interface TicketFieldView {
  readonly key: string;
  readonly label: string;
  /** Never a `FILE` field: it is not a filter (ADR-0143 §11). */
  readonly type: Exclude<CustomFieldDefinitionType, 'FILE'>;
  readonly operators: readonly CustomFieldFilterOperator[];
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly moreOptions: number;
}

export interface TicketFieldsView {
  /** The product, for the link to its form in the panel. */
  readonly productId: string;
  readonly tags: readonly string[];
  readonly moreTags: number;
  readonly fields: readonly TicketFieldView[];
}

export interface McpTicketFieldsDeps {
  /** The product of the organization with that exact ticket prefix. */
  readonly products: { idOfPrefix(prefix: string): Promise<Option<string>> };
  readonly data: Pick<TicketDataReader, 'catalogOf'>;
  readonly access: Pick<McpContentAccess, 'kindsFor' | 'kindsInAnyOf'>;
}

/**
 * The active fields shared with integrations of a catalog within the caps of ADR-0104 §5 (never a `FILE` one), options shared out in form order. `list_ticket_fields` and
 * `get_ticket_options` (ADR-0156 §2) answer them alike, so what an assistant reads to filter is what it reads to write.
 */
export function fieldViewsOf(catalog: TicketDataCatalog): readonly TicketFieldView[] {
  let optionsLeft = MCP_CATALOG_OPTIONS;
  return catalog.fields
    .flatMap((field) => (field.archived || field.type === 'FILE' ? [] : [{ ...field, type: field.type }]))
    .slice(0, MCP_CATALOG_FIELDS)
    .map((field): TicketFieldView => {
      const all = field.options ?? [];
      const shown = all.slice(0, Math.min(MCP_FIELD_OPTIONS, optionsLeft));
      optionsLeft -= shown.length;
      return {
        key: field.key,
        label: cutToCodePoints(field.label, MCP_FIELD_LABEL_LENGTH).text,
        type: field.type,
        operators: CUSTOM_FIELD_FILTER_OPERATORS[field.type],
        options: shown.map((option) => ({ value: option.value, label: cutToCodePoints(option.label, MCP_OPTION_LABEL_LENGTH).text })),
        moreOptions: all.length - shown.length,
      };
    });
}

/** The catalog within the caps of ADR-0104 §5: active tags and fields only (an archived one is not applied to new tickets). */
function viewOf(productId: string, catalog: TicketDataCatalog): TicketFieldsView {
  const tags = catalog.tags.filter((tag) => !tag.archived);
  return {
    productId,
    tags: tags.slice(0, MCP_CATALOG_TAGS).map((tag) => cutToCodePoints(tag.name, MCP_TAG_NAME_LENGTH).text),
    moreTags: Math.max(0, tags.length - MCP_CATALOG_TAGS),
    fields: fieldViewsOf(catalog),
  };
}

/**
 * ADR-0104 §5, `list_ticket_fields`: the valid values of the ticket data filters of `search_tickets` for one product, named by its ticket prefix. In the fixed order:
 * the policy (the agent holds a role in the product, so may read its tickets: the scope of `search_tickets`), then the client's permission and the product's
 * switch, read now, and, through OAuth, `mcp:ticket-data` in the token (the gate already refused a token without it; Slackbot has no scopes). Any failure answers
 * `None`, so a product that does not exist, one the agent may not read and one without the ticket data look identical. It writes nothing and logs no name.
 */
export class McpTicketFields {
  constructor(private readonly deps: McpTicketFieldsDeps) {}

  async execute(query: McpCaller & { readonly product: string }): Promise<Option<TicketFieldsView>> {
    const productId = await this.productOf(query.actor, query.product);
    if (productId === undefined) return None;
    if (query.scopes !== undefined && !query.scopes.includes(MCP_TICKET_DATA_SCOPE)) return None;
    if (!(await this.deps.access.kindsFor(query.client, productId)).includes('ticketData')) return None;
    return Some(viewOf(productId, await this.deps.data.catalogOf(productId)));
  }

  /** ADR-0104 §5, «Visibilidad en tools/list»: listed when the client may receive the ticket data and one of the agent's products turned it on; scopes do not count. */
  async listedFor(caller: McpCaller): Promise<boolean> {
    const { actor } = caller;
    if (actor.type !== 'AGENT') return false;
    return (await this.deps.access.kindsInAnyOf(caller.client, actor.memberships.map((membership) => membership.productId))).includes('ticketData');
  }

  /** The id of the product with that prefix when the agent holds a role in it; `undefined` otherwise, whether it exists or not. */
  private async productOf(actor: ActorRef, prefix: string): Promise<string | undefined> {
    if (actor.type !== 'AGENT') return undefined;
    const found = await this.deps.products.idOfPrefix(prefix);
    if (found.isNone()) return undefined;
    const id = found.unwrap();
    return actor.memberships.some((membership) => membership.productId === id) ? id : undefined;
  }
}
