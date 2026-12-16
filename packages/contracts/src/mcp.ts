import { z } from 'zod';
import { mcpContentFlagsShape, optionalMcpContentFlagsShape } from './mcp-content.js';
import { mcpTicketActionsShape, optionalMcpTicketActionsShape } from './mcp-actions.js';
import { MCP_CLIENT_IDS, MCP_OAUTH_CLIENT_IDS } from './mcp-client-ids.js';
import type { McpOAuthClientId } from './mcp-client-ids.js';
import { MAX_MARKDOWN_MESSAGE_BODY } from './message-markdown.js';
import { MAX_SEARCH_TEXT, MIN_SEARCH_TEXT } from './ticket-search.js';

/** ADR-0103 §6, ADR-0132: the client ids live in the zod-free `mcp-client-ids.ts`; these are their schemas. */
export { MCP_CLIENT_IDS, MCP_OAUTH_CLIENT_IDS, MCP_PRE_REGISTERED_CLIENT_IDS } from './mcp-client-ids.js';
export type { McpClientId, McpOAuthClientId } from './mcp-client-ids.js';
export const mcpClientIdSchema = z.enum(MCP_CLIENT_IDS);
export const mcpOAuthClientIdSchema = z.enum(MCP_OAUTH_CLIENT_IDS as [McpOAuthClientId, ...McpOAuthClientId[]]);

/**
 * One enabled client with the kinds of ticket content the organization allows it to receive (ADR-0104 §7), each one off when left out (a request or an event of
 * before ADR-0104). `reply` (ADR-0153 §5) and the four groups of ADR-0156 §8 (`editTicket`, `internalNote`, `escalate`, `linearIssue`) are the action keys of the client, each off when left out; the API refuses them on Slackbot (ADR-0153 §6, ADR-0156 §9). Strict: any other key is refused.
 */
const mcpClientEntrySchema = z.strictObject({ client: mcpClientIdSchema, ...optionalMcpContentFlagsShape, reply: z.boolean().optional(), ...optionalMcpTicketActionsShape });

/** A list of enabled clients, each one once. */
const mcpClientListSchema = z
  .array(mcpClientEntrySchema)
  .max(MCP_CLIENT_IDS.length)
  .refine((entries) => new Set(entries.map((entry) => entry.client)).size === entries.length, { error: 'validation.duplicates' });

/**
 * Why a known client cannot be enabled now, a fixed code: Slackbot needs the installation's Slack app (ADR-0077 §8, ADR-0103 §6) and its signing secret
 * (ADR-0077 §5). Clients tolerate a code they do not know yet.
 */
export const MCP_CLIENT_UNAVAILABLE_REASONS = ['SLACK_NOT_CONNECTED', 'SLACK_SIGNING_SECRET_MISSING'] as const;
export type McpClientUnavailableReason = (typeof MCP_CLIENT_UNAVAILABLE_REASONS)[number];

/**
 * Where one known client stands: enabled or not, and whether it can be enabled now (`unavailableReason` says why not, `null` when it can). An enabled client
 * may be unavailable (Slack was disconnected after Slackbot was enabled): it stays enabled, and can always be disabled. `preRegisteredClientId` (ADR-0132 §3) is
 * present only for the clients of `MCP_PRE_REGISTERED_CLIENT_IDS`, which are configured by hand with a public client id (Cursor, Gemini CLI and, ADR-0133 §2,
 * mcp-remote): the panel shows it to copy.
 */
export const mcpClientStandingSchema = z
  .object({ client: mcpClientIdSchema, enabled: z.boolean(), available: z.boolean(), unavailableReason: z.enum(MCP_CLIENT_UNAVAILABLE_REASONS).nullable(), preRegisteredClientId: z.string().optional() })
  .meta({ id: 'McpClientStanding' });
export type McpClientStanding = z.infer<typeof mcpClientStandingSchema>;

/**
 * ADR-0103 §6: the MCP clients the organization enabled, off by default (`updatedAt` null: never set, so none), and every client this build knows, in a fixed
 * order, with where it stands (`catalog`): what a client needs to show the clients without asking anything else.
 */
export const mcpClientsSchema = z
  .object({ clients: z.array(z.object({ client: mcpClientIdSchema, ...mcpContentFlagsShape, reply: z.boolean(), ...mcpTicketActionsShape })), updatedAt: z.iso.datetime().nullable(), catalog: z.array(mcpClientStandingSchema) })
  .meta({ id: 'McpClients' });
export type McpClients = z.infer<typeof mcpClientsSchema>;

/** ADR-0103 §6: the whole list of enabled MCP clients (TENANT_ADMIN only, decided by the API). Strict: a typo is never silently ignored in a setting. */
export const configureMcpClientsRequestSchema = z.strictObject({ clients: mcpClientListSchema }).meta({ id: 'ConfigureMcpClientsRequest' });
export type ConfigureMcpClientsRequest = z.infer<typeof configureMcpClientsRequestSchema>;

/**
 * The payload of `installation.mcp-clients-configured` (ADR-0103 §6): the list as it is after the change, each client with its four content permissions (ADR-0104
 * §7, always written since then; an event of before carries none, which reads as off); the actor rides on the envelope.
 */
export const mcpClientsConfiguredPayloadSchema = z.strictObject({ clients: mcpClientListSchema });

/** ADR-0077 §2: a tool answers at most 10 rows, and a link to see them all in the panel. ADR-0128 §1: the rows of a `search_tickets` page when none are asked. */
export const MCP_TOOL_ROWS = 10;
/**
 * ADR-0128 §1: the most rows of a `search_tickets` page, for Claude and Slackbot alike, with or without a text. 100 was measured (L6, 2026-12-01) at 15k-25k tokens,
 * sent twice by the server (text and structured content): past Claude Code's limit, so the product owner set 50.
 */
export const MCP_SEARCH_MAX_ROWS = 50;
/**
 * ADR-0128 §2: the notice every answer of a search with a text carries. It is fixed, the same whatever was found, so it says nothing of what the agent may not see:
 * the text engine may stop before every match, and whether it did is never told (ADR-0104 §6).
 */
export const MCP_TEXT_SEARCH_NOTICE =
  'A search by text is approximate: it may not return every matching ticket, even when nextCursor is null. For exact totals, search with filters only or use count_tickets.';

/** The exact number people use (`IBU-1042`, in capitals), never free text. */
const ticketNumberSchema = z.string().regex(/^[A-Z]{2,5}-[1-9][0-9]{0,14}$/);

/** The ticket prefix of a product, as in its ticket numbers (`IBU` for `IBU-1042`). */
const productPrefixSchema = z.string().regex(/^[A-Z]{2,5}$/);

/** Counts code points explicitly, as the API's `cutToCodePoints` does, so the cap never depends on how a zod version measures a string. */
const atMostCodePoints = (limit: number) => (text: string) => Array.from(text).length <= limit;

/** ADR-0077 §2: the arguments of the `get_ticket` tool, a closed schema: the exact number people use (`IBU-1042`, in capitals), never free text. */
export const getTicketToolArgumentsSchema = z.strictObject({
  number: ticketNumberSchema.meta({ description: 'The exact ticket number, for example IBU-1042' }),
});
export type GetTicketToolArguments = z.infer<typeof getTicketToolArgumentsSchema>;

const STATUS_CATEGORIES = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'] as const;
const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;

/** A non-empty list of values of a closed set, each once. */
const distinctOf = <const T extends readonly [string, ...string[]]>(values: T) =>
  z
    .array(z.enum(values))
    .min(1)
    .max(values.length)
    .refine((asked) => new Set(asked).size === asked.length, { error: 'validation.duplicates' });

/**
 * ADR-0104 §6: the words `search_tickets` searches, with the length of the panel's search (ADR-0082 §5): 3 to 200 characters (code points) once trimmed and in
 * NFC. PERSONAL DATA (ADR-0082 §7): never logged, measured, kept or put in a link.
 */
const searchTextSchema = z
  .string()
  .max(MAX_SEARCH_TEXT * 4) // a bound on what is read at all; the rule is the one in characters below
  .trim()
  .normalize('NFC')
  .refine((text) => Array.from(text).length >= MIN_SEARCH_TEXT && Array.from(text).length <= MAX_SEARCH_TEXT, { error: 'validation.search_text_length' });

/** ADR-0104 §6: a text and an exact number are two different lookups; a call names one of them. */
const textOrNumber = (args: { readonly text?: string | undefined; readonly number?: string | undefined }): boolean => args.text === undefined || args.number === undefined;

/** ADR-0128 §4: an instant of a date range, as the panel list takes it: an ISO 8601 date and time with its offset. */
const rangeInstantSchema = z.iso.datetime({ offset: true });

/**
 * ADR-0128 §4: the date ranges of the list, `from` included and `to` excluded, either end alone. The list refuses an end at or before the start, which the tool
 * answers as arguments that do not fit.
 */
const dateRangesShape = {
  createdFrom: rangeInstantSchema.optional().meta({ description: 'Only tickets created at or after this instant: an ISO 8601 date and time with its offset, such as 2026-11-01T00:00:00-03:00 (a date alone is refused)' }),
  createdTo: rangeInstantSchema.optional().meta({ description: 'Only tickets created before this instant (excluded), in the same format; after createdFrom when both are given' }),
  solvedFrom: rangeInstantSchema.optional().meta({ description: 'Only tickets whose last entry into a solved status was at or after this instant; a ticket reopened since then is not solved' }),
  solvedTo: rangeInstantSchema.optional().meta({ description: 'Only tickets whose last entry into a solved status was before this instant (excluded); after solvedFrom when both are given' }),
};

/**
 * ADR-0077 §2: the closed filters of `search_tickets`; ADR-0104 §6: and a text (strict: an unknown key is refused). The product is named by its ticket prefix
 * (decided 2026-11-09). ADR-0128 §1, §4: the size of the page (10 by default, up to 50), the cursor of the next page and the date ranges.
 */
const searchTicketsToolArgumentsShape = {
  text: searchTextSchema
    .optional()
    .meta({
      description:
        'Words to search for (3 to 200 characters), most relevant first: in the ticket number, the working subject and the contact name, and in the public messages of the products where your organization and the product allow the conversation. Never in internal notes or escalations. Not together with number',
    }),
  product: productPrefixSchema.optional().meta({ description: 'The ticket prefix of a product, as in its ticket numbers (IBU for IBU-1042)' }),
  statusCategories: distinctOf(STATUS_CATEGORIES).optional().meta({ description: 'Only tickets whose status is in one of these categories' }),
  assignedToMe: z.boolean().optional().meta({ description: 'Only the tickets assigned to the signed-in agent' }),
  number: ticketNumberSchema.optional().meta({ description: 'The exact ticket number, for example IBU-1042' }),
  priorities: distinctOf(PRIORITIES).optional().meta({ description: 'Only tickets with one of these priorities' }),
  breached: z.boolean().optional().meta({ description: 'Only tickets with a breached SLA target now' }),
  slaAtRisk: z.boolean().optional().meta({ description: 'Only tickets with an SLA target at risk or breached now' }),
  // ADR-0121 §6: a company by its id or its exact name (no partial match), and a contact by the exact e-mail, for every agent. Filters only take tickets away.
  company: z.string().trim().normalize('NFC').min(1).max(200).optional().meta({ description: 'Only tickets of customers linked to this company, given by its id or its exact name (no partial match)' }),
  contactEmail: z
    .string()
    .trim()
    .max(254)
    .regex(/^[^\s@<>]+@[^\s@<>]+$/u)
    .optional()
    .meta({ description: "Only tickets of the customer with exactly this e-mail address (no partial match); the address is never returned" }),
  ...dateRangesShape,
  limit: z
    .int()
    .min(1)
    .max(MCP_SEARCH_MAX_ROWS)
    .optional()
    .meta({ description: `How many tickets this page returns: ${MCP_TOOL_ROWS} by default, up to ${MCP_SEARCH_MAX_ROWS}` }),
  cursor: z.string().min(1).max(200).optional().meta({ description: 'The nextCursor of the previous page, with the same other arguments, to get the next page' }),
};
export const searchTicketsToolArgumentsSchema = z
  .strictObject(searchTicketsToolArgumentsShape)
  .refine(textOrNumber, { error: 'validation.text_with_number', path: ['text'] });
export type SearchTicketsToolArguments = z.infer<typeof searchTicketsToolArgumentsSchema>;

/** ADR-0077 §2, ADR-0062 §1: the views of `list_my_escalations`: «Todas» (the default), «Asignadas a mí», «Derivé yo» and the queue of the agent's teams. */
export const MCP_ESCALATION_VIEWS = ['all', 'assigned', 'opened', 'teams'] as const;
export type McpEscalationView = (typeof MCP_ESCALATION_VIEWS)[number];

/** ADR-0077 §2: the arguments of `list_my_escalations`, one closed view (strict). */
export const listMyEscalationsToolArgumentsSchema = z.strictObject({
  view: z
    .enum(MCP_ESCALATION_VIEWS)
    .optional()
    .meta({ description: 'all: the escalations of your help desk teams (the default); assigned: of the tickets assigned to you; opened: the ones you opened; teams: the queue of your teams' }),
});
export type ListMyEscalationsToolArguments = z.infer<typeof listMyEscalationsToolArgumentsSchema>;

const standing = z.enum(['ON_TIME', 'AT_RISK', 'BREACHED', 'PAUSED', 'MET', 'STOPPED']);

/**
 * ADR-0077 §3: a ticket as facts, as an allowlist (`z.object` strips anything else). Never the customer's e-mail or phone, never a message, an internal note,
 * an excerpt, the subject the customer opened with, an attachment or its name. The working subject is the only text a person wrote, with the contact's exact
 * e-mail replaced. A link is `null` when the panel's address is not known.
 */
const ticketFactsSchema = z.object({
  number: z.string(),
  product: z.string().nullable(),
  subject: z.string().nullable(),
  contact: z.object({ name: z.string(), company: z.string().nullable() }),
  status: z.object({ name: z.string().nullable(), category: z.enum(STATUS_CATEGORIES) }),
  priority: z.enum(PRIORITIES),
  topic: z.string().nullable(),
  assignee: z.string().nullable(),
  sla: z.object({ firstResponse: standing.nullable(), resolution: standing }).nullable(), // ADR-0135 §5: `firstResponse` is `null` without a live first-response clock
  url: z.string().nullable(),
});

/** ADR-0077 §3: an escalation as facts, never its reason, summary, questions, answers, notes or closing text, nor the subjects of its tickets. */
const escalationFactsSchema = z.object({
  state: z.enum(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']),
  team: z.string().nullable(),
  level: z.number().int(),
  assignee: z.string().nullable(),
  sla: z.object({ take: standing.nullable(), resolve: standing }).nullable(), // ADR-0136 §5: `take` is `null` without a live take clock
  linkedTickets: z.number().int().min(1),
  url: z.string().nullable(),
});

/** ADR-0104 §3: a related ticket as facts: its number, status and its category, product and link. Never its subject, customer or assignee. */
const relatedTicketFactsSchema = z.object({
  number: z.string(),
  product: z.string().nullable(),
  status: z.object({ name: z.string().nullable(), category: z.enum(STATUS_CATEGORIES) }),
  url: z.string().nullable(),
});

/** ADR-0104 §5, «(continúa en Tasuke Desk)»: what follows a text that was cut, in the language of the tools' answers (English, like the e-mail mark). */
export const MCP_TEXT_CONTINUES_MARK = '(continues in Tasuke Desk)';
/** What a cut text ends with: one space, then the continuation mark. The longest text is `MCP_MESSAGE_TEXT_LENGTH` plus this. */
export const MCP_TEXT_CONTINUES_SUFFIX = ` ${MCP_TEXT_CONTINUES_MARK}`;

/** ADR-0104 §5: `get_ticket` answers at most 20 tags of the ticket and 20 of its company, each name cut at 60 characters, and at most 20 custom field values. */
export const MCP_TICKET_DATA_TAGS = 20;
export const MCP_TAG_NAME_LENGTH = 60;
export const MCP_TICKET_DATA_FIELDS = 20;
/** ADR-0104 §5: a field's label is cut at 60 characters and its value at 500, then the continuation mark. */
export const MCP_FIELD_LABEL_LENGTH = 60;
export const MCP_FIELD_VALUE_LENGTH = 500;

/** ADR-0104 §4: at most 5 file names per message (and, ADR-0143 §10, per `FILE` field), each at most 100 characters, and how many more there are. */
export const MCP_ATTACHMENT_NAMES = 5;
export const MCP_ATTACHMENT_NAME_LENGTH = 100;
/** ADR-0157 §3: with the attachments kind, `get_ticket_conversation` lists the files of a message with their ids: at most the 10 a message may hold. */
export const MCP_ATTACHMENT_FILES = 10;

/** ADR-0118 §1: the types of a custom field, in the code's vocabulary. */
export const MCP_CUSTOM_FIELD_TYPES = ['TEXT', 'NUMBER', 'DATE', 'CHECKBOX', 'SELECT', 'MULTI_SELECT', 'FILE'] as const;
/** ADR-0143 §11: the types `list_ticket_fields` lists and `search_tickets` may filter by: a `FILE` field is never one. */
export const MCP_FILTERABLE_FIELD_TYPES = ['TEXT', 'NUMBER', 'DATE', 'CHECKBOX', 'SELECT', 'MULTI_SELECT'] as const;

const tagNameSchema = z.string().refine(atMostCodePoints(MCP_TAG_NAME_LENGTH));
const fieldLabelSchema = z.string().refine(atMostCodePoints(MCP_FIELD_LABEL_LENGTH));

/**
 * ADR-0104 §2, §5: the ticket data of `get_ticket`, only with its two keys and, through OAuth, `mcp:ticket-data`: the current names of the ticket's tags and of its
 * company's tags in the product, and the values of the fields shared with integrations (`label` and the text a template shows: an option's label, a CHECKBOX as
 * Yes or No), plain and redacted (§4), how many of each are left out. Never the system context nor a CONTEXT value the page reported. PERSONAL DATA in a `TEXT`.
 */
const ticketDataSchema = z.object({
  tags: z.array(tagNameSchema).max(MCP_TICKET_DATA_TAGS),
  moreTags: z.number().int().min(0),
  companyTags: z.array(tagNameSchema).max(MCP_TICKET_DATA_TAGS),
  moreCompanyTags: z.number().int().min(0),
  fields: z
    .array(
      z.object({
        key: z.string(),
        label: fieldLabelSchema,
        type: z.enum(MCP_CUSTOM_FIELD_TYPES),
        value: z.string().refine(atMostCodePoints(MCP_FIELD_VALUE_LENGTH + MCP_TEXT_CONTINUES_SUFFIX.length)),
        truncated: z.boolean(),
        /**
         * ADR-0143 §10: a `FILE` field's files, only with the public messages key and scope on top of the ticket data's: the name (plain, the contact's e-mail
         * replaced, cut), the type and the size, never the content, an id or an address to download. Absent otherwise (`value` is then the count alone). PERSONAL DATA in a name.
         */
        files: z
          .array(z.object({ name: z.string().refine(atMostCodePoints(MCP_ATTACHMENT_NAME_LENGTH)), contentType: z.string().max(255), size: z.number().int().min(0) }))
          .max(MCP_ATTACHMENT_NAMES)
          .optional(),
        moreFiles: z.number().int().min(0).optional(),
      }),
    )
    .max(MCP_TICKET_DATA_FIELDS),
  moreFields: z.number().int().min(0),
});

/**
 * ADR-0077 §3, ADR-0104 §3: what `get_ticket` answers, the ticket and its escalations as facts, and at most `MCP_TOOL_ROWS` of its related tickets the agent
 * may read. `moreRelated`: there may be more readable related tickets than shown, never a count (a count could reveal the unreadable ones). `ticketData` only
 * when the ticket data passes its checks (ADR-0104 §5); absent otherwise, without saying why.
 */
export const getTicketToolResultSchema = ticketFactsSchema.extend({
  escalations: z.array(escalationFactsSchema),
  related: z.array(relatedTicketFactsSchema).max(MCP_TOOL_ROWS),
  moreRelated: z.boolean(),
  ticketData: ticketDataSchema.optional(),
});
export type GetTicketToolResult = z.infer<typeof getTicketToolResultSchema>;

/** ADR-0104 §5: `list_ticket_fields` answers at most 100 active tags, and at most 50 options of a field and 200 in all, each label cut at 60 characters. */
export const MCP_CATALOG_TAGS = 100;
export const MCP_FIELD_OPTIONS = 50;
export const MCP_CATALOG_OPTIONS = 200;
export const MCP_OPTION_LABEL_LENGTH = 60;
/** ADR-0118 §2: a product has at most 20 active custom fields. */
export const MCP_CATALOG_FIELDS = 20;

/** ADR-0118 §10, Q9: the operators of the inbox filter by custom field value (`is`, `includes`, `gte`, `lte`); which ones a field takes depends on its type. */
export const MCP_FIELD_OPERATORS = ['is', 'includes', 'gte', 'lte'] as const;
export type McpFieldOperator = (typeof MCP_FIELD_OPERATORS)[number];

/** ADR-0104 §5: the arguments of `list_ticket_fields`, a closed schema: one product by its ticket prefix, nothing else. */
export const listTicketFieldsToolArgumentsSchema = z.strictObject({
  product: productPrefixSchema.meta({ description: 'The ticket prefix of a product, as in its ticket numbers (IBU for IBU-1042)' }),
});
export type ListTicketFieldsToolArguments = z.infer<typeof listTicketFieldsToolArgumentsSchema>;

/**
 * ADR-0104 §5: one active custom field shared with integrations as `list_ticket_fields` answers it: its `key` (what a filter names), label, type, the operators
 * it takes as a filter (none for a `TEXT`, which never filters) and, for a STATIC SELECT or MULTI_SELECT, its options (never a HOST field's: the product signs
 * them per customer) with how many more there are.
 */
const catalogFieldSchema = z.object({
  key: z.string(),
  label: fieldLabelSchema,
  type: z.enum(MCP_FILTERABLE_FIELD_TYPES),
  operators: z.array(z.enum(MCP_FIELD_OPERATORS)).max(MCP_FIELD_OPERATORS.length),
  options: z.array(z.object({ value: z.string(), label: z.string().refine(atMostCodePoints(MCP_OPTION_LABEL_LENGTH)) })).max(MCP_FIELD_OPTIONS),
  moreOptions: z.number().int().min(0),
});

/**
 * ADR-0104 §5: what `list_ticket_fields` answers for one product: the valid values of the ticket data filters of `search_tickets`. Its active tags (for the ticket
 * and for the company alike) and how many more, its active fields shared with integrations, and the link to the product's form in the panel.
 */
export const listTicketFieldsToolResultSchema = z.object({
  product: z.string(),
  tags: z.array(tagNameSchema).max(MCP_CATALOG_TAGS),
  moreTags: z.number().int().min(0),
  fields: z.array(catalogFieldSchema).max(MCP_CATALOG_FIELDS),
  url: z.string().nullable(),
});
export type ListTicketFieldsToolResult = z.infer<typeof listTicketFieldsToolResultSchema>;

/** ADR-0104 §6: at most 20 tag names of each kind and 20 field clauses in one search, each value at most 100 characters (the longest option value). */
export const MCP_SEARCH_TAGS = 20;
export const MCP_SEARCH_FIELD_CLAUSES = 20;
export const MCP_SEARCH_FIELD_VALUE_LENGTH = 100;

const searchTagNamesSchema = z.array(z.string().min(1).refine(atMostCodePoints(MCP_TAG_NAME_LENGTH))).min(1).max(MCP_SEARCH_TAGS);

/**
 * ADR-0104 §6: the ticket data filters of `search_tickets`, exact filters only, never free text in a value: tags of the ticket and tags of its company by name
 * (a ticket with ANY of the names of a filter), and custom field clauses by `key` with an operator of the inbox (ADR-0118 §10: `is`, `includes`, `gte`, `lte`),
 * every clause applying. They need the product, like the inbox. `list_ticket_fields` lists the valid names, keys, operators and options.
 */
const ticketDataFiltersShape = {
  tags: searchTagNamesSchema.optional().meta({ description: 'Only tickets with ANY of these tags of their own (names as list_ticket_fields lists them). Needs product' }),
  companyTags: searchTagNamesSchema.optional().meta({ description: "Only tickets whose company has ANY of these tags in the product. Needs product" }),
  fields: z
    .array(
      z.strictObject({
        key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/),
        op: z.enum(MCP_FIELD_OPERATORS),
        value: z.string().min(1).refine(atMostCodePoints(MCP_SEARCH_FIELD_VALUE_LENGTH)),
      }),
    )
    .min(1)
    .max(MCP_SEARCH_FIELD_CLAUSES)
    .optional()
    .meta({ description: 'Custom field clauses (key, operator and exact value, as list_ticket_fields lists them; a CHECKBOX takes true or false, a DATE YYYY-MM-DD), every one applying. Needs product' }),
};

/**
 * ADR-0104 §5, §6: `search_tickets` with the ticket data filters, the schema its calls are parsed with and the one `tools/list` shows a caller who may receive the
 * ticket data in one of their products. A filter of the ticket data without the product is refused, like the inbox's custom field filter.
 */
export const searchTicketsWithTicketDataToolArgumentsSchema = z
  .strictObject({ ...searchTicketsToolArgumentsShape, ...ticketDataFiltersShape })
  .refine(textOrNumber, { error: 'validation.text_with_number', path: ['text'] })
  .refine((args) => args.product !== undefined || (args.tags === undefined && args.companyTags === undefined && args.fields === undefined), { error: 'validation.required', path: ['product'] });
export type SearchTicketsWithTicketDataToolArguments = z.infer<typeof searchTicketsWithTicketDataToolArgumentsSchema>;

/** The arguments of `search_tickets` that only a caller with the ticket data may use: a call that names any of them needs `mcp:ticket-data` (ADR-0104 §6). */
export const MCP_TICKET_DATA_SEARCH_FILTERS = ['tags', 'companyTags', 'fields'] as const;

/**
 * ADR-0077 §2–§3: what `search_tickets` answers: the tickets of the page as facts and the link «ver todo en el panel» (`null` without the panel's address).
 * ADR-0128 §1-§2: up to `MCP_SEARCH_MAX_ROWS` of them, where the next page begins (`null` on the last one) and, only with a text, the fixed notice.
 */
export const searchTicketsToolResultSchema = z.object({
  tickets: z.array(ticketFactsSchema).max(MCP_SEARCH_MAX_ROWS),
  url: z.string().nullable(),
  nextCursor: z.string().nullable(),
  notice: z.literal(MCP_TEXT_SEARCH_NOTICE).optional(),
});
export type SearchTicketsToolResult = z.infer<typeof searchTicketsToolResultSchema>;

/** ADR-0128 §3: the most tickets one count of `count_tickets` holds (the board's `STATUS_COUNT_CAP`); past it the count says `capped`. */
export const MCP_TICKET_COUNT_CAP = 1000;
/** ADR-0128 §4: the groups of `count_tickets` that cut a date range into weeks or months; each needs the complete range of its own date. */
export const MCP_COUNT_PERIOD_GROUPS = ['createdWeek', 'createdMonth', 'solvedWeek', 'solvedMonth'] as const;
/** ADR-0128 §3: what `count_tickets` groups by: a dimension of the ticket or, with the range of its date, a period. */
export const MCP_COUNT_GROUPS = ['statusCategory', 'status', 'priority', 'topic', 'product', 'assignee', ...MCP_COUNT_PERIOD_GROUPS] as const;
export type McpCountGroup = (typeof MCP_COUNT_GROUPS)[number];

/**
 * ADR-0128 §3: the filters of `count_tickets` are the closed filters of `search_tickets` (the same shapes, the same checks) without what only a page has (the text, the
 * exact number, the size and the cursor), and the group. A text is never counted: the text engine gives no exact count and its cap is read before the agent's scope.
 */
const countTicketsToolArgumentsShape = {
  ...z.strictObject(searchTicketsToolArgumentsShape).omit({ text: true, number: true, limit: true, cursor: true }).shape,
  groupBy: z.enum(MCP_COUNT_GROUPS).optional().meta({
    description:
      'Count per group instead of only the total: statusCategory, status, priority, topic, product, assignee, or a period: createdWeek, createdMonth (by creation date) and solvedWeek, solvedMonth (by last entry into a solved status). A period group needs both ends of that same date (createdFrom and createdTo, or solvedFrom and solvedTo), at most 53 weeks or 24 months; weeks start on Monday and are cut in the signed-in agent\'s time zone',
  }),
};
export const countTicketsToolArgumentsSchema = z.strictObject(countTicketsToolArgumentsShape);
export type CountTicketsToolArguments = z.infer<typeof countTicketsToolArgumentsSchema>;

/** ADR-0128 §3, ADR-0104 §6: `count_tickets` with the ticket data filters, as `search_tickets` has them: the schema its calls are parsed with, within one product. */
export const countTicketsWithTicketDataToolArgumentsSchema = z
  .strictObject({ ...countTicketsToolArgumentsShape, ...ticketDataFiltersShape })
  .refine((args) => args.product !== undefined || (args.tags === undefined && args.companyTags === undefined && args.fields === undefined), { error: 'validation.required', path: ['product'] });
export type CountTicketsWithTicketDataToolArguments = z.infer<typeof countTicketsWithTicketDataToolArgumentsSchema>;

/** ADR-0128 §3: one count, at most `MCP_TICKET_COUNT_CAP`, and whether it reached the cap (there may be more). */
const ticketCountShape = { count: z.int().min(0).max(MCP_TICKET_COUNT_CAP), capped: z.boolean() };

/**
 * ADR-0128 §3, §4: what `count_tickets` answers: the total and, when a group was asked, a count per group with its readable label (`null` when it has none, such as an
 * unassigned ticket), the product it belongs to when the label is of a status or a topic (their names repeat between products) and, for a period, its start as an
 * instant. The zone the periods were cut in (UTC when the agent has none), and the link «ver todo en el panel» (`null` without the panel's address).
 */
export const countTicketsToolResultSchema = z.object({
  total: z.object(ticketCountShape),
  groups: z.array(z.object({ label: z.string().nullable(), product: z.string().nullable().optional(), start: z.iso.datetime().optional(), ...ticketCountShape })).optional(),
  timeZone: z.string(),
  url: z.string().nullable(),
});
export type CountTicketsToolResult = z.infer<typeof countTicketsToolResultSchema>;

/** ADR-0077 §2–§3: what `list_my_escalations` answers: at most `MCP_TOOL_ROWS` escalations as facts and the link «ver todo en el panel». */
export const listMyEscalationsToolResultSchema = z.object({ escalations: z.array(escalationFactsSchema).max(MCP_TOOL_ROWS), url: z.string().nullable() });
export type ListMyEscalationsToolResult = z.infer<typeof listMyEscalationsToolResultSchema>;

/** ADR-0104 §5: `get_ticket_conversation` answers at most the 20 most recent messages of the kinds that pass its checks. */
export const MCP_CONVERSATION_MESSAGES = 20;
/** ADR-0104 §5: the most characters of a message's text (after the protections of §4), then the continuation mark. */
export const MCP_MESSAGE_TEXT_LENGTH = 2000;

/** ADR-0104 §5: the arguments of `get_ticket_conversation`, a closed schema: the exact number of the ticket, nothing else (no kind, page or size). */
export const getTicketConversationToolArgumentsSchema = z.strictObject({
  number: ticketNumberSchema.meta({ description: 'The exact ticket number, for example IBU-1042' }),
});
export type GetTicketConversationToolArguments = z.infer<typeof getTicketConversationToolArgumentsSchema>;

/**
 * ADR-0104 §5: one message of the timeline, as an allowlist. The author is a kind of the code's vocabulary (`IMPORTED` without the name it had at the other help
 * desk; `AUTOMATION` and `INTEGRATION`, an integration's note (ADR-0126), only on internal notes), never a name or an address. The text is plain, already cut and redacted (§4): PERSONAL DATA for the assistant only.
 */
const conversationMessageSchema = z.object({
  visibility: z.enum(['PUBLIC', 'INTERNAL']),
  author: z.enum(['CONTACT', 'AGENT', 'AUTOMATION', 'INTEGRATION', 'IMPORTED']),
  at: z.iso.datetime(),
  text: z.string().refine(atMostCodePoints(MCP_MESSAGE_TEXT_LENGTH + MCP_TEXT_CONTINUES_SUFFIX.length)),
  truncated: z.boolean(),
  attachments: z.array(z.string().refine(atMostCodePoints(MCP_ATTACHMENT_NAME_LENGTH))).max(MCP_ATTACHMENT_NAMES),
  moreAttachments: z.number().int().min(0),
  /**
   * ADR-0157 §3: the message's files that still have a name, only with the attachments kind (both keys) and the `mcp:attachments` scope; absent otherwise. The id is
   * what `get_attachment` asks for; the name is plain, redacted and cut like `attachments`; `type` is the media type. PERSONAL DATA in a name.
   */
  files: z
    .array(z.object({ id: z.string(), name: z.string().refine(atMostCodePoints(MCP_ATTACHMENT_NAME_LENGTH)), type: z.string().max(255), size: z.number().int().min(0) }))
    .max(MCP_ATTACHMENT_FILES)
    .optional(),
});

/**
 * ADR-0104 §5: what `get_ticket_conversation` answers: at most `MCP_CONVERSATION_MESSAGES` messages in chronological order, how many earlier messages of the kinds
 * included are left out (never whether a kind that did not pass has any) and the link to the ticket in the panel (`null` without the panel's address).
 */
export const getTicketConversationToolResultSchema = z.object({
  number: z.string(),
  messages: z.array(conversationMessageSchema).max(MCP_CONVERSATION_MESSAGES),
  earlierMessages: z.number().int().min(0),
  url: z.string().nullable(),
});
export type GetTicketConversationToolResult = z.infer<typeof getTicketConversationToolResultSchema>;

/**
 * ADR-0157 §3: the arguments of `get_attachment`, a closed schema: the ticket's exact number, the id of one of the files `get_ticket_conversation` lists, and where to
 * continue a text file. The offset counts characters, not bytes.
 */
export const getAttachmentToolArgumentsSchema = z.strictObject({
  ticket: ticketNumberSchema.meta({ description: 'The exact ticket number, for example IBU-1042' }),
  attachmentId: z.uuid().meta({ description: 'The id of a file listed by get_ticket_conversation' }),
  offset: z.number().int().min(0).optional().meta({ description: 'Text files only: the character to continue from, the nextOffset of the previous page. Leave it out for the first page, which also carries the download link' }),
});
export type GetAttachmentToolArguments = z.infer<typeof getAttachmentToolArgumentsSchema>;

/**
 * ADR-0157 §3: what `get_attachment` answers, an allowlist. `download` (the single-use link, ADR-0157 §5) only on the first page; `text` for a text file, one page
 * of it with the customer's e-mail replaced, `nextOffset` while some is left. An image goes as an MCP `image` content block, never in this structure. PERSONAL
 * DATA in the name and the text.
 */
export const getAttachmentToolResultSchema = z.object({
  name: z.string().refine(atMostCodePoints(MCP_ATTACHMENT_NAME_LENGTH)),
  type: z.string().max(255),
  size: z.number().int().min(0),
  download: z.object({ url: z.string(), expiresAt: z.iso.datetime() }).optional(),
  text: z.object({ content: z.string(), offset: z.number().int().min(0), nextOffset: z.number().int().min(0).optional() }).optional(),
});
export type GetAttachmentToolResult = z.infer<typeof getAttachmentToolResultSchema>;

/** ADR-0104 §5: `get_escalation_dialogue` answers at most 5 escalations of a ticket, each with its 8 most recent steps with text, of at most 1,000 characters. */
export const MCP_DIALOGUE_ESCALATIONS = 5;
export const MCP_DIALOGUE_STEPS = 8;
export const MCP_DIALOGUE_STEP_TEXT_LENGTH = 1000;

/** ADR-0104 §5, ADR-0070 §2: the steps of an escalation that carry text, in the code's vocabulary. */
export const MCP_DIALOGUE_STEP_KINDS = ['OPENED', 'INFORMATION_REQUESTED', 'INFORMATION_PROVIDED', 'REDIRECTED', 'RESOLVED', 'RETURNED', 'ESCALATION_NOTE'] as const;

/** ADR-0104 §5: the arguments of `get_escalation_dialogue`, a closed schema: the exact number of the ticket, nothing else (no escalation, page or size). */
export const getEscalationDialogueToolArgumentsSchema = z.strictObject({
  number: ticketNumberSchema.meta({ description: 'The exact ticket number, for example IBU-1042' }),
});
export type GetEscalationDialogueToolArguments = z.infer<typeof getEscalationDialogueToolArgumentsSchema>;

/**
 * ADR-0104 §5: one step of an escalation's dialogue, as an allowlist: its kind, the side that wrote it (the help desk or the team; `null` when the read cannot
 * tell), its instant and its text, plain, already redacted and cut (§4). Never a person's name or id, never a file name. PERSONAL DATA for the assistant only.
 */
const dialogueStepSchema = z.object({
  kind: z.enum(MCP_DIALOGUE_STEP_KINDS),
  side: z.enum(['HELP_DESK', 'TEAM']).nullable(),
  at: z.iso.datetime(),
  text: z.string().refine(atMostCodePoints(MCP_DIALOGUE_STEP_TEXT_LENGTH + MCP_TEXT_CONTINUES_SUFFIX.length)),
  truncated: z.boolean(),
});

/**
 * ADR-0104 §5: an escalation with its dialogue: the facts of `get_ticket` (state, target team, level) and when it opened and closed, at most
 * `MCP_DIALOGUE_STEPS` steps in chronological order, how many earlier steps with text are left out and the link to the escalation in the panel.
 */
const dialogueEscalationSchema = z.object({
  state: z.enum(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']),
  team: z.string().nullable(),
  level: z.number().int(),
  openedAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  steps: z.array(dialogueStepSchema).max(MCP_DIALOGUE_STEPS),
  earlierSteps: z.number().int().min(0),
  url: z.string().nullable(),
});

/**
 * ADR-0104 §5: what `get_escalation_dialogue` answers: at most `MCP_DIALOGUE_ESCALATIONS` escalations of the ticket the agent may read (the open ones first,
 * then the most recent), how many more there are and the link to the ticket in the panel (`null` without the panel's address).
 */
export const getEscalationDialogueToolResultSchema = z.object({
  number: z.string(),
  escalations: z.array(dialogueEscalationSchema).max(MCP_DIALOGUE_ESCALATIONS),
  moreEscalations: z.number().int().min(0),
  url: z.string().nullable(),
});
export type GetEscalationDialogueToolResult = z.infer<typeof getEscalationDialogueToolResultSchema>;

/**
 * ADR-0153 §1: the arguments of `reply_to_ticket`, a closed schema: the exact number of the ticket and the text, Markdown of the subset of ADR-0087 with the panel's
 * largest length. Anything else (files, cc, status, a common reply, the marks of the panel's reply) is refused as an unknown argument.
 */
export const replyToTicketToolArgumentsSchema = z.strictObject({
  ticket: ticketNumberSchema.meta({ description: 'The exact ticket number, for example IBU-1042' }),
  body: z.string().min(1).max(MAX_MARKDOWN_MESSAGE_BODY).meta({ description: 'The text of the reply to the customer, in Markdown (bold, italic, lists, links; no images or files)' }),
});
export type ReplyToTicketToolArguments = z.infer<typeof replyToTicketToolArgumentsSchema>;

/**
 * ADR-0153 §1: what `reply_to_ticket` answers, facts only: the ticket's number, the id of the reply, when it leaves (the agent can undo it in the panel until
 * then) and the ticket's link in the panel (`null` without the panel's address).
 */
export const replyToTicketToolResultSchema = z.object({
  ticket: z.string(),
  messageId: z.uuid(),
  sendAt: z.iso.datetime(),
  url: z.string().nullable(),
});
export type ReplyToTicketToolResult = z.infer<typeof replyToTicketToolResultSchema>;

/** ADR-0156 §2: one choice of `get_ticket_options`, what a write tool takes (`id`) and what a person reads (`name`). Never an e-mail. */
const ticketChoiceSchema = z.object({ id: z.string(), name: z.string() });

/** ADR-0156 §2: the most choices of each list `get_ticket_options` answers; a list is never cut silently by the schema, so the tool reads them within these. */
export const MCP_OPTIONS_STATUSES = 100;
export const MCP_OPTIONS_TOPICS = 500;
export const MCP_OPTIONS_ASSIGNEES = 200;
export const MCP_OPTIONS_TEAMS = 100;

/** ADR-0156 §2: the arguments of `get_ticket_options`, a closed schema: the exact number of one ticket. */
export const getTicketOptionsToolArgumentsSchema = z.strictObject({
  ticket: ticketNumberSchema.meta({ description: 'The exact ticket number, for example IBU-1042' }),
});
export type GetTicketOptionsToolArguments = z.infer<typeof getTicketOptionsToolArgumentsSchema>;

/**
 * ADR-0156 §2: what `get_ticket_options` answers for one ticket, facts only. `edit` (the client and the product allow «Editar el ticket»): the statuses the ticket can
 * move to from where it is (never one of the `CLOSED` category), the active topics, the priorities and the agents who can be assigned (names only). `ticketData`
 * (also the ticket data permission of ADR-0104): the active tags and the fields shared with integrations, never a file field. `escalate` (the group «Derivar» is
 * on): the teams the ticket can be escalated to. A group the caller may not use is `null`, so it never says whether it exists.
 */
export const getTicketOptionsToolResultSchema = z.object({
  ticket: z.string(),
  edit: z
    .object({
      statuses: z.array(ticketChoiceSchema).max(MCP_OPTIONS_STATUSES),
      topics: z.array(ticketChoiceSchema).max(MCP_OPTIONS_TOPICS),
      priorities: z.array(ticketChoiceSchema).max(4),
      assignees: z.array(ticketChoiceSchema).max(MCP_OPTIONS_ASSIGNEES),
    })
    .nullable(),
  ticketData: z
    .object({
      tags: z.array(ticketChoiceSchema.extend({ name: tagNameSchema })).max(MCP_CATALOG_TAGS),
      moreTags: z.number().int().min(0),
      fields: z.array(catalogFieldSchema.omit({ operators: true })).max(MCP_CATALOG_FIELDS),
    })
    .nullable(),
  escalate: z.object({ teams: z.array(ticketChoiceSchema).max(MCP_OPTIONS_TEAMS) }).nullable(),
  url: z.string().nullable(),
});
export type GetTicketOptionsToolResult = z.infer<typeof getTicketOptionsToolResultSchema>;

/** ADR-0156 §3: the changes of `update_ticket`, in the order they are applied (the status last, because the workflow may ask for fields before it resolves). */
export const MCP_TICKET_CHANGES = ['priority', 'topic', 'assignee', 'tags', 'fields', 'status'] as const;
export type McpTicketChange = (typeof MCP_TICKET_CHANGES)[number];

/** ADR-0156 §3: why a change was refused, a closed code with a fixed text and no detail. */
export const MCP_TICKET_CHANGE_REFUSALS = ['closed_status', 'data_not_allowed', 'not_found', 'not_allowed', 'not_available', 'blocked', 'unavailable'] as const;
export type McpTicketChangeRefusal = (typeof MCP_TICKET_CHANGE_REFUSALS)[number];

/** ADR-0156 §3: the most tags added or removed, and fields set, in one call, as the panel takes them. */
export const MCP_UPDATE_TAGS = 50;
export const MCP_UPDATE_FIELDS = 20;
export const MCP_UPDATE_FIELD_VALUE_LENGTH = 1000;
export const MCP_UPDATE_FIELD_ITEMS = 200;

const updateFieldValueSchema = z
  .union([z.string().max(MCP_UPDATE_FIELD_VALUE_LENGTH), z.number(), z.boolean(), z.array(z.string().max(MCP_UPDATE_FIELD_VALUE_LENGTH)).max(MCP_UPDATE_FIELD_ITEMS)])
  .nullable();

/**
 * ADR-0156 §3: the arguments of `update_ticket`, a closed schema: the exact number of the ticket and, all optional but at least one, a status, topic, assignee
 * (`null` leaves it unassigned), priority, tags to add and remove (by id) and the values of fields by key (`null` clears one). Ids come from `get_ticket_options`.
 */
export const updateTicketToolArgumentsSchema = z
  .strictObject({
    ticket: ticketNumberSchema.meta({ description: 'The exact ticket number, for example IBU-1042' }),
    statusId: z.uuid().optional().meta({ description: 'The id of a status from get_ticket_options; never a closed one' }),
    topicId: z.uuid().optional().meta({ description: 'The id of an active topic from get_ticket_options' }),
    assigneeId: z.uuid().nullable().optional().meta({ description: 'The id of an agent from get_ticket_options, or null to leave the ticket unassigned' }),
    priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
    tags: z
      .strictObject({ add: z.array(z.uuid()).max(MCP_UPDATE_TAGS).optional(), remove: z.array(z.uuid()).max(MCP_UPDATE_TAGS).optional() })
      .refine((tags) => (tags.add?.length ?? 0) + (tags.remove?.length ?? 0) > 0, { error: 'validation.empty' })
      .optional()
      .meta({ description: 'Tags to add and to remove, by id from get_ticket_options' }),
    fields: z
      .record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/), updateFieldValueSchema)
      .refine((fields) => Object.keys(fields).length >= 1 && Object.keys(fields).length <= MCP_UPDATE_FIELDS, { error: 'validation.fields' })
      .optional()
      .meta({ description: 'Values of custom fields by key from get_ticket_options (null clears one); never a file field' }),
  })
  .refine((args) => [args.statusId, args.topicId, args.assigneeId, args.priority, args.tags, args.fields].some((change) => change !== undefined), { error: 'validation.no_changes' });
export type UpdateTicketToolArguments = z.infer<typeof updateTicketToolArgumentsSchema>;

/**
 * ADR-0156 §3: what `update_ticket` answers, facts only: the ticket's number, the changes applied in order, the change that was refused with its closed reason and
 * a fixed text (`null` when none was) and the link to the ticket in the panel. Nothing is rolled back: what was applied stays.
 */
export const updateTicketToolResultSchema = z.object({
  ticket: z.string(),
  applied: z.array(z.enum(MCP_TICKET_CHANGES)).max(MCP_TICKET_CHANGES.length),
  refused: z.object({ change: z.enum(MCP_TICKET_CHANGES), reason: z.enum(MCP_TICKET_CHANGE_REFUSALS), message: z.string() }).nullable(),
  url: z.string().nullable(),
});
export type UpdateTicketToolResult = z.infer<typeof updateTicketToolResultSchema>;

/** ADR-0156 §4: the arguments of `add_internal_note`, a closed schema: the number and the Markdown of the subset of ADR-0087 with the panel's largest length. No files, no images, no visibility. */
export const addInternalNoteToolArgumentsSchema = z.strictObject({
  ticket: ticketNumberSchema.meta({ description: 'The exact ticket number, for example IBU-1042' }),
  body: z.string().min(1).max(MAX_MARKDOWN_MESSAGE_BODY).meta({ description: 'The text of the internal note, in Markdown (bold, italic, lists, links; no images or files). Only agents read it' }),
});
export type AddInternalNoteToolArguments = z.infer<typeof addInternalNoteToolArgumentsSchema>;

/** ADR-0156 §4: what `add_internal_note` answers, facts only: the ticket's number, the id of the note and the ticket's link in the panel (`null` without the panel's address). */
export const addInternalNoteToolResultSchema = z.object({ ticket: z.string(), noteId: z.uuid(), url: z.string().nullable() });
export type AddInternalNoteToolResult = z.infer<typeof addInternalNoteToolResultSchema>;

/** ADR-0156 §5: the lengths of an escalation's texts, as the panel takes them (ADR-0055): a reason up to 1000 characters and a summary up to 5000, trimmed and in NFC. */
export const MCP_ESCALATION_REASON_LENGTH = 1000;
export const MCP_ESCALATION_SUMMARY_LENGTH = 5000;

/** ADR-0156 §5: the arguments of `escalate_ticket`, a closed schema: the number, a team id from `get_ticket_options`, the reason and the summary the team needs. */
export const escalateTicketToolArgumentsSchema = z.strictObject({
  ticket: ticketNumberSchema.meta({ description: 'The exact ticket number, for example IBU-1042' }),
  teamId: z.uuid().meta({ description: 'The id of a team from the escalate list of get_ticket_options' }),
  reason: z.string().trim().normalize('NFC').min(1).max(MCP_ESCALATION_REASON_LENGTH).meta({ description: 'Why the ticket is escalated, for the team that receives it' }),
  summary: z.string().trim().normalize('NFC').min(1).max(MCP_ESCALATION_SUMMARY_LENGTH).meta({ description: 'What the team needs to know to work the ticket' }),
});
export type EscalateTicketToolArguments = z.infer<typeof escalateTicketToolArgumentsSchema>;

/** ADR-0156 §5: what `escalate_ticket` answers, facts only: the ticket's number, the id of the escalation, the team it went to and the ticket's link in the panel. */
export const escalateTicketToolResultSchema = z.object({ ticket: z.string(), escalationId: z.uuid(), team: z.object({ id: z.string(), name: z.string() }), url: z.string().nullable() });
export type EscalateTicketToolResult = z.infer<typeof escalateTicketToolResultSchema>;

/** ADR-0156 §6: the arguments of `open_linear_issue`, a closed schema: the number of the ticket and nothing else. */
export const openLinearIssueToolArgumentsSchema = z.strictObject({
  ticket: ticketNumberSchema.meta({ description: 'The exact ticket number, for example IBU-1042' }),
});
export type OpenLinearIssueToolArguments = z.infer<typeof openLinearIssueToolArgumentsSchema>;

/** ADR-0156 §6: what `open_linear_issue` answers: the ticket's number, whether this call created the issue (`false`: the ticket already had it) and the issue's identifier and address. */
export const openLinearIssueToolResultSchema = z.object({ ticket: z.string(), created: z.boolean(), issue: z.object({ identifier: z.string(), url: z.string() }) });
export type OpenLinearIssueToolResult = z.infer<typeof openLinearIssueToolResultSchema>;
