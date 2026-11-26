import { listTicketFieldsToolArgumentsSchema, listTicketFieldsToolResultSchema, MCP_CATALOG_OPTIONS, MCP_CATALOG_TAGS, MCP_FIELD_OPTIONS } from '@tasuke/contracts';
import type { ListTicketFieldsToolArguments, ListTicketFieldsToolResult } from '@tasuke/contracts';
import { TICKET_FIELDS_SCOPES } from '../../application/mcp-ticket-fields.js';
import type { McpTicketFields, TicketFieldsView } from '../../application/mcp-ticket-fields.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { panelLink } from './tool-output.js';

/**
 * ADR-0104 §5: one fixed text for every failure (a prefix nobody has, a product the agent may not read, a client or a product without the ticket data): "not
 * found", "not allowed" and "not available" look identical, so the answer never tells which check failed nor whether the product exists.
 */
export const LIST_TICKET_FIELDS_UNAVAILABLE_TEXT = 'No ticket fields of a product with that prefix are available to you.';

/** The strict whitelist of ADR-0104 §5: each field named, nothing passed through (never an id). */
function resultOf(product: string, view: TicketFieldsView, panelUrl: string | undefined): ListTicketFieldsToolResult {
  return {
    product,
    tags: [...view.tags],
    moreTags: view.moreTags,
    fields: view.fields.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      operators: [...field.operators],
      options: field.options.map((option) => ({ value: option.value, label: option.label })),
      moreOptions: field.moreOptions,
    })),
    url: panelLink(panelUrl, '/product/form', [], view.productId),
  };
}

/**
 * `list_ticket_fields` (ADR-0104 §5): the valid values of the ticket data filters of `search_tickets` for one product, only with the ticket data's two keys (and,
 * through OAuth, `mcp:ticket-data`). Listed only for a caller who may receive the ticket data in one of their products.
 */
export function listTicketFieldsTool(query: Pick<McpTicketFields, 'execute' | 'listedFor'>): McpTool {
  return {
    name: 'list_ticket_fields',
    title: 'List the ticket fields of a product',
    description:
      `Lists the valid values of the tag and custom field filters of search_tickets for one product (its ticket prefix, such as IBU), only when your organization and the product allow ticket data: up to ${MCP_CATALOG_TAGS} active tag names (they apply to tickets and to companies alike), and the active custom fields shared with integrations, each with its key, label, type and the filter operators it takes (is for SELECT and CHECKBOX, includes for MULTI_SELECT, gte and lte for NUMBER and DATE; a TEXT field takes none). A SELECT or MULTI_SELECT with fixed options lists up to ${MCP_FIELD_OPTIONS} of them (value and label, ${MCP_CATALOG_OPTIONS} in all); a field whose options the product signs per customer lists none: filter it with the values get_ticket shows. It also links to the product's form in the panel.`,
    input: listTicketFieldsToolArgumentsSchema,
    output: listTicketFieldsToolResultSchema,
    scopes: TICKET_FIELDS_SCOPES,
    listedFor: (ctx: McpCallContext) => query.listedFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { product } = args as ListTicketFieldsToolArguments; // parsed with `input` by the server before the call
      const read = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, product });
      if (read.isNone()) return { kind: 'refused', reason: 'not_found', text: LIST_TICKET_FIELDS_UNAVAILABLE_TEXT };
      return { kind: 'ok', data: resultOf(product, read.unwrap(), ctx.panelUrl) };
    },
  };
}
