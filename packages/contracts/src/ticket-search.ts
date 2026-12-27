import { z } from 'zod';
import { listTicketsQuerySchema, ticketListItemSchema } from './tickets.js';

/** ADR-0082 §5: the length of a search text, in characters (code points) of its NFC form once trimmed. The API checks it again. */
export const MIN_SEARCH_TEXT = 3;
export const MAX_SEARCH_TEXT = 200;
/** ADR-0082 §5: pages of 25 matches, up to 50. */
export const MAX_SEARCH_PAGE_SIZE = 50;

const codePoints = (text: string): number => [...text].length;
const list = listTicketsQuerySchema.shape;

/**
 * `POST /v1/tickets/search` (ADR-0082 §5): a READ whose text `q` travels in the body, never in a URL (proxies and access logs keep URLs). `q` is trimmed and taken in NFC, then
 * it must have from 3 to 200 characters (code points, so an accent or an emoji is one). PERSONAL DATA: a refused text is never repeated (the issue says only `#/q` and a code).
 *
 * The filters are the list's (`GET /v1/tickets`) as JSON values: the ones that take several values take an array, the flags are booleans. Not the order (`sort`: a search is by
 * relevance, the newest first among equals) nor the exact lookups by number (`number`, `zendeskNumber`: the panel's exact path). `pageSize` is 1 to 50 (25 when it is not given)
 * and `cursor` what the previous page answered as `nextCursor`. STRICT: a field nobody declared is refused, not ignored.
 */
export const searchTicketsRequestSchema = z
  .strictObject({
    q: z
      .string()
      .max(MAX_SEARCH_TEXT * 4) // a bound on what is read at all; the rule is the one in characters below
      .trim()
      .normalize('NFC')
      .refine((text) => codePoints(text) >= MIN_SEARCH_TEXT && codePoints(text) <= MAX_SEARCH_TEXT, { error: 'validation.search_text_length' })
      .describe('What the agent typed: 3 to 200 characters (code points) once trimmed and in NFC. Personal data: never repeated in an error.'),
    productId: list.productId,
    ownerTeamId: list.ownerTeamId,
    statusCategory: list.statusCategory,
    statusId: list.statusId,
    assignee: list.assignee,
    priority: list.priority,
    source: list.source,
    topicId: list.topicId,
    topicScope: list.topicScope,
    tagId: list.tagId,
    companyTagId: list.companyTagId,
    bulletinId: list.bulletinId, // ADR-0173 §5
    companyId: list.companyId,
    contactId: list.contactId,
    discarded: z.boolean().optional(),
    breached: z.boolean().optional(),
    slaAtRisk: z.boolean().optional(),
    slaAtRiskOnly: z.boolean().optional(), // ADR-0159 §6
    createdFrom: list.createdFrom, // ADR-0128 §4
    createdTo: list.createdTo,
    solvedFrom: list.solvedFrom,
    solvedTo: list.solvedTo,
    syncRole: list.syncRole,
    customField: list.customField, // ADR-0118 §10: the same clauses as the list, as an array
    customFieldColumn: list.customFieldColumn,
    cursor: z.string().min(1).max(200).optional(),
    pageSize: z.number().int().min(1).max(MAX_SEARCH_PAGE_SIZE).optional(),
  })
  .meta({ id: 'SearchTicketsRequest' });
export type SearchTicketsRequest = z.infer<typeof searchTicketsRequestSchema>;

/**
 * A page of the matches of `POST /v1/tickets/search` (ADR-0082 §5): rows of the list, most relevant first, and where the next page begins (absent on the last one). There is no
 * total. `degraded`: the organization chose Atlas Search and the text indexes answered (whole words only). `truncated`: more than 200 tickets match, so the panel asks to
 * narrow the text or the filters.
 */
export const ticketSearchPageSchema = z
  .object({ items: z.array(ticketListItemSchema), nextCursor: z.string().optional(), degraded: z.boolean(), truncated: z.boolean() })
  .meta({ id: 'TicketSearchPage' });
export type TicketSearchPage = z.infer<typeof ticketSearchPageSchema>;

/** ADR-0082 §2: the engines an organization can search tickets with: MongoDB's text indexes (the default, always there) or Atlas Search. */
export const ticketSearchEngineSchema = z.enum(['text', 'atlas']);

/**
 * `GET|PUT /v1/ticket-search/engine` (ADR-0082 §2): the engine the organization chose (`text` while it never chose) and whether Atlas Search can serve it where its tickets
 * live: `available` (the store has it; on MongoDB Community the panel shows the option disabled) and the worst status of its indexes (`building` shows «preparando el
 * índice»; `outdated`: it answers with an older definition until Atlas is chosen again, phase C; `unknown`: a change was kept but the store could not tell where the index
 * stands right after). `available: null` means NOT KNOWN (the store could not be read right after a kept change): the panel keeps Atlas on offer, never disabled, and the
 * status is then `unknown` too. Never who chose it: the audit trail keeps that.
 */
export const ticketSearchEngineViewSchema = z
  .object({
    engine: ticketSearchEngineSchema,
    atlas: z
      .object({
        available: z.boolean().nullable().describe('Whether the store has Atlas Search; null when it could not be read (then the status is unknown).'),
        status: z.enum(['missing', 'building', 'outdated', 'ready', 'failed', 'unknown']),
      })
      .refine((atlas) => atlas.available !== null || atlas.status === 'unknown', { error: 'An unknown availability says nothing of the index', path: ['status'] }),
  })
  .meta({ id: 'TicketSearchEngineView' });
export type TicketSearchEngineView = z.infer<typeof ticketSearchEngineViewSchema>;

/** `PUT /v1/ticket-search/engine`: the engine to search with. STRICT: a setting, where a field silently ignored would be a surprise. */
export const chooseTicketSearchEngineRequestSchema = z.strictObject({ engine: ticketSearchEngineSchema }).meta({ id: 'ChooseTicketSearchEngineRequest' });
export type ChooseTicketSearchEngineRequest = z.infer<typeof chooseTicketSearchEngineRequestSchema>;
