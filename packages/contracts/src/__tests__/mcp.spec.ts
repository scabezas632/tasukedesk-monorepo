import { describe, expect, it } from 'vitest';
import {
  configureMcpClientsRequestSchema,
  countTicketsToolArgumentsSchema,
  countTicketsToolResultSchema,
  countTicketsWithTicketDataToolArgumentsSchema,
  getEscalationDialogueToolArgumentsSchema,
  getEscalationDialogueToolResultSchema,
  getTicketConversationToolArgumentsSchema,
  getTicketConversationToolResultSchema,
  getTicketToolArgumentsSchema,
  replyToTicketToolArgumentsSchema,
  getTicketOptionsToolArgumentsSchema,
  getTicketOptionsToolResultSchema,
  updateTicketToolArgumentsSchema,
  addInternalNoteToolArgumentsSchema,
  addInternalNoteToolResultSchema,
  escalateTicketToolArgumentsSchema,
  escalateTicketToolResultSchema,
  openLinearIssueToolArgumentsSchema,
  openLinearIssueToolResultSchema,
  updateTicketToolResultSchema,
  replyToTicketToolResultSchema,
  mcpConsentSchema,
  getTicketToolResultSchema,
  listMyEscalationsToolArgumentsSchema,
  listMyEscalationsToolResultSchema,
  listTicketFieldsToolArgumentsSchema,
  listTicketFieldsToolResultSchema,
  MCP_ATTACHMENT_NAME_LENGTH,
  MCP_ATTACHMENT_NAMES,
  MCP_CATALOG_OPTIONS,
  MCP_CATALOG_TAGS,
  MCP_CLIENT_IDS,
  MCP_OAUTH_CLIENT_IDS,
  mcpEventSchemas,
  mcpOAuthClientIdSchema,
  ownMcpGrantSchema,
  MCP_CONVERSATION_MESSAGES,
  MCP_COUNT_GROUPS,
  MCP_COUNT_PERIOD_GROUPS,
  MCP_TICKET_COUNT_CAP,
  MCP_DIALOGUE_ESCALATIONS,
  MCP_DIALOGUE_STEP_TEXT_LENGTH,
  MCP_DIALOGUE_STEPS,
  MCP_FIELD_LABEL_LENGTH,
  MCP_FIELD_OPTIONS,
  MCP_FIELD_VALUE_LENGTH,
  MCP_MESSAGE_TEXT_LENGTH,
  MCP_OAUTH_SCOPES,
  MCP_OPTION_LABEL_LENGTH,
  MCP_TAG_NAME_LENGTH,
  MCP_TEXT_CONTINUES_MARK,
  MCP_TEXT_CONTINUES_SUFFIX,
  MCP_TICKET_DATA_FIELDS,
  MCP_TICKET_DATA_TAGS,
  MCP_SEARCH_MAX_ROWS,
  MCP_TEXT_SEARCH_NOTICE,
  MCP_PRE_REGISTERED_CLIENT_IDS,
  MCP_TOOL_ROWS,
  mcpClientStandingSchema,
  mcpClientsSchema,
  searchTicketsToolArgumentsSchema,
  searchTicketsToolResultSchema,
  searchTicketsWithTicketDataToolArgumentsSchema,
} from '../index.js';

describe('the MCP clients setting (ADR-0103 §6)', () => {
  it('knows Slackbot, Claude and the clients of ADR-0132, in this order', () => {
    expect(MCP_CLIENT_IDS).toEqual(['slackbot', 'claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote']);
  });

  it('has OAuth clients: every client but Slackbot, which has no grant (ADR-0132 §1)', () => {
    expect(MCP_OAUTH_CLIENT_IDS).toEqual(['claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote']);
    expect(mcpOAuthClientIdSchema.safeParse('chatgpt').success).toBe(true);
    expect(mcpOAuthClientIdSchema.safeParse('slackbot').success).toBe(false);
    expect(mcpOAuthClientIdSchema.safeParse('bard').success).toBe(false);
  });

  it('ADR-0132 §3: the pre-registered client ids are the public ones, of OAuth clients, and the catalog entry may carry one', () => {
    expect(MCP_PRE_REGISTERED_CLIENT_IDS).toEqual({ cursor: 'tasuke-cursor', gemini: 'tasuke-gemini-cli', 'mcp-remote': 'tasuke-mcp-remote' });
    for (const client of Object.keys(MCP_PRE_REGISTERED_CLIENT_IDS)) expect(mcpOAuthClientIdSchema.safeParse(client).success).toBe(true);
    const standing = { client: 'cursor', enabled: true, available: true, unavailableReason: null };
    expect(mcpClientStandingSchema.parse({ ...standing, preRegisteredClientId: 'tasuke-cursor' })).toEqual({ ...standing, preRegisteredClientId: 'tasuke-cursor' });
    expect(mcpClientStandingSchema.parse(standing)).toEqual(standing);
  });

  it('ADR-0133 §1: the consent names the OAuth client\'s mcpClient (optional, additive), and refuses a client that is not one', () => {
    const consent = { status: 'AWAITING_CONSENT', clientName: 'mcp-remote', redirectHost: '127.0.0.1:3335', organizationName: 'Acme', agentName: null, scopes: ['mcp:tickets'], expiresAt: '2026-12-02T10:00:00.000Z' };
    expect(mcpConsentSchema.parse({ ...consent, client: 'mcp-remote' }).client).toBe('mcp-remote');
    expect(mcpConsentSchema.parse(consent).client).toBeUndefined();
    expect(mcpConsentSchema.safeParse({ ...consent, client: 'slackbot' }).success).toBe(false);
  });

  it.each(['claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote'])('names %s in a grant of «IAs conectadas» and in the grant events, never slackbot', (client) => {
    const row = { id: '00000000-0000-7000-8000-0000000000a1', client, clientName: 'X', connectedAt: '2026-12-02T10:00:00.000Z', lastActiveAt: null };
    expect(ownMcpGrantSchema.safeParse(row).success).toBe(true);
    expect(ownMcpGrantSchema.safeParse({ ...row, client: 'slackbot' }).success).toBe(false);
    const issued = { grantId: row.id, agentId: row.id, client, provider: 'acme', scopes: ['mcp:tickets'] };
    expect(mcpEventSchemas['mcp.grant-issued'].safeParse(issued).success).toBe(true);
    expect(mcpEventSchemas['mcp.grant-issued'].safeParse({ ...issued, client: 'slackbot' }).success).toBe(false);
  });

  const standing = (enabled: boolean, available: boolean) => ({ client: 'slackbot', enabled, available, unavailableReason: available ? null : 'SLACK_NOT_CONNECTED' });

  it('reads the enabled clients, when the list last changed (null: never set, so none) and where each known client stands', () => {
    expect(mcpClientsSchema.safeParse({ clients: [], updatedAt: null, catalog: [standing(false, false)] }).success).toBe(true);
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'slackbot', conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false, reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false }], updatedAt: '2026-11-07T10:00:00.000Z', catalog: [standing(true, true)] }).success).toBe(true);
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'slackbot', conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false, reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false }], updatedAt: '2026-11-07T10:00:00.000Z', catalog: [standing(true, false)] }).success).toBe(true);
  });

  it('says, for each enabled client, every one of the four content permissions of ADR-0104 §7', () => {
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'claude', conversation: false, internalNotes: true, escalationDialogue: false, ticketData: false, attachments: false, reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false }], updatedAt: null, catalog: [] }).success).toBe(true);
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'claude' }], updatedAt: null, catalog: [] }).success).toBe(false);
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'claude', conversation: false, internalNotes: true, escalationDialogue: false }], updatedAt: null, catalog: [] }).success).toBe(false);
  });

  it('says the attachments permission of a client too (ADR-0157 §1), and takes it off when left out of the request', () => {
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'claude', conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: true, reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false }], updatedAt: null, catalog: [] }).success).toBe(true);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ client: 'claude', attachments: true }] }).success).toBe(true);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ client: 'claude', attachments: 'yes' }] }).success).toBe(false);
  });

  it('says that Slackbot waits for the signing secret of the Slack app (ADR-0077 §5)', () => {
    expect(mcpClientsSchema.safeParse({ clients: [], updatedAt: null, catalog: [{ ...standing(false, false), unavailableReason: 'SLACK_SIGNING_SECRET_MISSING' }] }).success).toBe(true);
  });

  it('says why a client cannot be enabled with a fixed code, never a sentence', () => {
    expect(mcpClientsSchema.safeParse({ clients: [], updatedAt: null, catalog: [{ ...standing(false, false), unavailableReason: 'Connect Slack first' }] }).success).toBe(false);
    expect(mcpClientsSchema.safeParse({ clients: [], updatedAt: null }).success).toBe(false);
  });

  it('takes the whole list of clients to change it, and nothing else', () => {
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ client: 'slackbot' }] }).success).toBe(true);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [] }).success).toBe(true);
  });

  it('takes the content permissions of each client (ADR-0104 §7), each one off when left out', () => {
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ client: 'slackbot', conversation: true, internalNotes: false, escalationDialogue: true, ticketData: false }] }).success).toBe(true);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ client: 'claude', ticketData: true }] }).success).toBe(true);
  });

  it.each([
    ['an unknown client', { clients: [{ client: 'bard' }] }],
    ['the same client twice', { clients: [{ client: 'slackbot' }, { client: 'slackbot' }] }],
    ['a client as a bare name', { clients: ['slackbot'] }],
    ['a content permission that is not a flag', { clients: [{ client: 'slackbot', conversation: 'yes' }] }],
    ['a content kind that does not exist', { clients: [{ client: 'slackbot', ticketNotes: true }] }],
    ['anything else beside the clients', { clients: [], productId: 'x' }],
  ])('refuses %s', (_, body) => {
    expect(configureMcpClientsRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('the get_ticket tool arguments (ADR-0077 §2)', () => {
  it('takes the exact number of a ticket', () => {
    expect(getTicketToolArgumentsSchema.parse({ number: 'IBU-1042' })).toEqual({ number: 'IBU-1042' });
  });

  it.each([
    ['a number in lower case', { number: 'ibu-1042' }],
    ['free text', { number: 'the ticket of Jane' }],
    ['no number', {}],
    ['anything else beside it', { number: 'IBU-1042', email: 'jane@example.com' }],
  ])('refuses %s', (_, args) => {
    expect(getTicketToolArgumentsSchema.safeParse(args).success).toBe(false);
  });
});

describe('the search_tickets tool arguments (ADR-0077 §2): closed filters', () => {
  it('takes every filter of the ADR, and none at all', () => {
    const all = { product: 'IBU', statusCategories: ['OPEN', 'WAITING_CUSTOMER'], assignedToMe: true, number: 'IBU-1042', priorities: ['URGENT'], breached: true, slaAtRisk: false };
    expect(searchTicketsToolArgumentsSchema.parse(all)).toEqual(all);
    expect(searchTicketsToolArgumentsSchema.parse({})).toEqual({});
  });

  it('takes a company by its id or its exact name and a contact e-mail (ADR-0121 §6), trimmed', () => {
    expect(searchTicketsToolArgumentsSchema.parse({ company: '  Acme SpA ', contactEmail: ' Jane@Example.com ' })).toEqual({ company: 'Acme SpA', contactEmail: 'Jane@Example.com' });
    expect(searchTicketsToolArgumentsSchema.parse({ company: '00000000-0000-7000-8000-0000000000c1' })).toEqual({ company: '00000000-0000-7000-8000-0000000000c1' });
  });

  it.each([
    ['free text', { q: 'invoice' }],
    ['a subject', { subject: 'invoice' }],
    ['a product by name', { product: 'iBuilder' }],
    ['a product in lower case', { product: 'ibu' }],
    ['a status name instead of a category', { statusCategories: ['Esperando al cliente'] }],
    ['an empty list of categories', { statusCategories: [] }],
    ['a category twice', { statusCategories: ['OPEN', 'OPEN'] }],
    ['an unknown priority', { priorities: ['CRITICAL'] }],
    ['a priority twice', { priorities: ['LOW', 'LOW'] }],
    ['a number in lower case', { number: 'ibu-1042' }],
    ['a flag as text', { breached: 'true' }],
    ['an empty page', { limit: 0 }],
    ['a page over 50 rows', { limit: 51 }],
    ['a page size as text', { limit: '50' }],
    ['a page over 50 rows with a text', { text: 'factura', limit: 51 }],
    ['an empty cursor', { cursor: '' }],
    ['a date without a time', { createdFrom: '2026-11-01' }],
    ['a time without its offset', { solvedTo: '2026-11-01T00:00:00' }],
    ['an empty company', { company: '   ' }],
    ['a company name longer than any company', { company: 'a'.repeat(201) }],
    ['an e-mail without an at sign', { contactEmail: 'jane.example.com' }],
    ['an e-mail with a display name', { contactEmail: 'Jane <jane@example.com>' }],
    ['an e-mail longer than any address', { contactEmail: `${'a'.repeat(250)}@example.com` }],
  ])('refuses %s', (_, args) => {
    expect(searchTicketsToolArgumentsSchema.safeParse(args).success).toBe(false);
  });

  // ADR-0128 §1, §4: the page (10 by default, up to 50, with or without a text), the cursor of the next one and the date ranges, ISO instants with their offset.
  it('takes the size of a page, a cursor and the date ranges', () => {
    const args = { limit: 50, cursor: 'abc', createdFrom: '2026-11-01T00:00:00-03:00', createdTo: '2026-12-01T03:00:00Z', solvedFrom: '2026-11-15T03:00:00.000Z', solvedTo: '2026-11-20T03:00:00Z' };
    expect(searchTicketsToolArgumentsSchema.parse(args)).toEqual(args);
    expect(searchTicketsToolArgumentsSchema.parse({ text: 'factura', limit: 50 })).toEqual({ text: 'factura', limit: 50 });
    expect(searchTicketsWithTicketDataToolArgumentsSchema.safeParse({ text: 'factura', limit: 51 }).success).toBe(false);
    expect([MCP_TOOL_ROWS, MCP_SEARCH_MAX_ROWS]).toEqual([10, 50]);
    expect(searchTicketsToolArgumentsSchema.safeParse({ limit: 51 }).success).toBe(false);
  });

  // ADR-0104 §6: words to search, with the length of the panel's search (ADR-0082 §5), never with an exact number (its own lookup).
  it('takes a text of 3 to 200 characters once trimmed and in NFC, alone or with the filters', () => {
    expect(searchTicketsToolArgumentsSchema.parse({ text: '  factura  ' })).toEqual({ text: 'factura' });
    expect(searchTicketsToolArgumentsSchema.parse({ text: 'e\u0301xito', product: 'IBU', priorities: ['HIGH'] })).toEqual({ text: 'éxito', product: 'IBU', priorities: ['HIGH'] });
    expect(searchTicketsToolArgumentsSchema.parse({ text: '🙂'.repeat(200) }).text).toHaveLength(400);
    expect(searchTicketsWithTicketDataToolArgumentsSchema.parse({ text: 'factura', product: 'IBU', tags: ['Obra'] })).toEqual({ text: 'factura', product: 'IBU', tags: ['Obra'] });
  });

  it.each([
    ['a text too short once trimmed', { text: '  ab  ' }],
    ['a text too long', { text: 'a'.repeat(201) }],
    ['a text that is not a string', { text: 42 }],
    ['a text with an exact number', { text: 'factura', number: 'IBU-1042' }],
  ])('refuses %s', (_, args) => {
    expect(searchTicketsToolArgumentsSchema.safeParse(args).success).toBe(false);
    expect(searchTicketsWithTicketDataToolArgumentsSchema.safeParse(args).success).toBe(false);
  });

  const row = {
    number: 'IBU-1', product: 'iBuilder', subject: null, contact: { name: 'Jane', company: null }, status: { name: 'Abierto', category: 'OPEN' }, priority: 'HIGH',
    topic: null, assignee: null, sla: null, url: null,
  };

  // ADR-0128 §1-§2: up to 50 rows, where the next page begins, and only the fixed notice of a text search: anything else is stripped.
  it('answers at most the rows of a page, as facts, the next cursor and only the fixed notice: anything else is stripped', () => {
    const parsed = searchTicketsToolResultSchema.parse({ tickets: [{ ...row, email: 'jane@example.com', excerpt: 'secret' }], url: null, nextCursor: 'next', truncated: true });
    expect(parsed).toEqual({ tickets: [row], url: null, nextCursor: 'next' });
    expect(searchTicketsToolResultSchema.parse({ tickets: [], url: null, nextCursor: null, notice: MCP_TEXT_SEARCH_NOTICE }).notice).toBe(MCP_TEXT_SEARCH_NOTICE);
    expect(searchTicketsToolResultSchema.safeParse({ tickets: [], url: null, nextCursor: null, notice: 'there are 300 more' }).success).toBe(false);
    expect(searchTicketsToolResultSchema.safeParse({ tickets: Array.from({ length: MCP_SEARCH_MAX_ROWS }, () => row), url: null, nextCursor: null }).success).toBe(true);
    expect(searchTicketsToolResultSchema.safeParse({ tickets: Array.from({ length: MCP_SEARCH_MAX_ROWS + 1 }, () => row), url: null, nextCursor: null }).success).toBe(false);
  });
});

describe('the list_my_escalations tool arguments (ADR-0077 §2): one view', () => {
  it.each(['all', 'assigned', 'opened', 'teams'])('takes the view %s', (view) => {
    expect(listMyEscalationsToolArgumentsSchema.parse({ view })).toEqual({ view });
  });

  it('takes no view (the panel default, «Todas»)', () => {
    expect(listMyEscalationsToolArgumentsSchema.parse({})).toEqual({});
  });

  it.each([
    ['an unknown view', { view: 'mine' }],
    ['a state', { view: 'opened', state: 'closed' }],
    ['a team id', { view: 'teams', teamId: '00000000-0000-7000-8000-000000000001' }],
  ])('refuses %s', (_, args) => {
    expect(listMyEscalationsToolArgumentsSchema.safeParse(args).success).toBe(false);
  });

  const row = { state: 'PENDING', team: 'Facturación', level: 2, assignee: null, sla: null, linkedTickets: 1, url: null };

  it('answers at most the rows of the ADR, as facts: anything else is stripped', () => {
    expect(listMyEscalationsToolResultSchema.parse({ escalations: [{ ...row, reason: 'secret' }], url: null })).toEqual({ escalations: [row], url: null });
    expect(listMyEscalationsToolResultSchema.safeParse({ escalations: Array.from({ length: MCP_TOOL_ROWS + 1 }, () => row), url: null }).success).toBe(false);
  });
});

describe('the get_ticket tool result (ADR-0077 §3, ADR-0104 §3)', () => {
  const ticket = {
    number: 'IBU-1', product: 'iBuilder', subject: null, contact: { name: 'Jane', company: null }, status: { name: 'Abierto', category: 'OPEN' }, priority: 'HIGH',
    topic: null, assignee: null, sla: null, url: null, escalations: [],
  };
  const related = { number: 'IBU-2', product: 'iBuilder', status: { name: 'Resuelto', category: 'SOLVED' }, url: null };

  it('answers the related tickets as facts only: number, status and its category, product and link; anything else is stripped', () => {
    const parsed = getTicketToolResultSchema.parse({ ...ticket, related: [{ ...related, subject: 'secret', assignee: 'Ana' }], moreRelated: true });
    expect(parsed).toEqual({ ...ticket, related: [related], moreRelated: true });
  });

  it('answers at most the rows of the ADR, and only whether there may be more, never a count', () => {
    expect(getTicketToolResultSchema.safeParse({ ...ticket, related: Array.from({ length: MCP_TOOL_ROWS + 1 }, () => related), moreRelated: false }).success).toBe(false);
    expect(getTicketToolResultSchema.safeParse({ ...ticket, related: [], moreRelated: 2 }).success).toBe(false);
  });
});

describe('the get_ticket_conversation tool (ADR-0104 §5)', () => {
  it('takes the exact number of a ticket, and nothing else', () => {
    expect(getTicketConversationToolArgumentsSchema.parse({ number: 'IBU-1042' })).toEqual({ number: 'IBU-1042' });
    for (const args of [{ number: 'ibu-1042' }, {}, { number: 'IBU-1042', visibility: 'INTERNAL' }, { number: 'IBU-1042', limit: 50 }]) {
      expect(getTicketConversationToolArgumentsSchema.safeParse(args).success).toBe(false);
    }
  });

  it('keeps the caps of the ADR: 20 messages, 2,000 characters of text, 5 file names of 100 characters each', () => {
    expect([MCP_CONVERSATION_MESSAGES, MCP_MESSAGE_TEXT_LENGTH, MCP_ATTACHMENT_NAMES, MCP_ATTACHMENT_NAME_LENGTH]).toEqual([20, 2000, 5, 100]);
  });

  const message = { visibility: 'PUBLIC', author: 'CONTACT', at: '2026-11-25T10:00:00.000Z', text: 'Hello', truncated: false, attachments: ['invoice.pdf'], moreAttachments: 0 };
  const result = { number: 'IBU-1', messages: [message], earlierMessages: 0, url: null };

  it('answers each message with its visibility, author kind, instant, text and file names; anything else is stripped', () => {
    const parsed = getTicketConversationToolResultSchema.parse({ ...result, messages: [{ ...message, authorName: 'Jane', email: 'jane@example.com', body: '<p>x</p>' }], subject: 'secret' });
    expect(parsed).toEqual(result);
  });

  it.each([
    ['an author kind outside the code vocabulary', { author: 'CUSTOMER' }],
    ['a visibility that does not exist', { visibility: 'EXTERNAL' }],
    ['a text longer than the cap plus its continuation suffix', { text: 'x'.repeat(MCP_MESSAGE_TEXT_LENGTH + MCP_TEXT_CONTINUES_SUFFIX.length + 1) }],
    ['more file names than the cap', { attachments: Array.from({ length: MCP_ATTACHMENT_NAMES + 1 }, () => 'a.pdf') }],
    ['a file name longer than the cap', { attachments: ['x'.repeat(MCP_ATTACHMENT_NAME_LENGTH + 1)] }],
  ])('refuses %s', (_, change) => {
    expect(getTicketConversationToolResultSchema.safeParse({ ...result, messages: [{ ...message, ...change }] }).success).toBe(false);
  });

  it('takes a text cut at the cap that ends with its continuation suffix, and no more', () => {
    expect(MCP_TEXT_CONTINUES_SUFFIX).toBe(` ${MCP_TEXT_CONTINUES_MARK}`);
    const longest = `${'x'.repeat(MCP_MESSAGE_TEXT_LENGTH)}${MCP_TEXT_CONTINUES_SUFFIX}`;
    expect(getTicketConversationToolResultSchema.safeParse({ ...result, messages: [{ ...message, text: longest, truncated: true }] }).success).toBe(true);
  });

  // The use case counts its caps in characters (code points), and so does the schema, explicitly (`atMostCodePoints`, as for a dialogue step): never UTF-16 units.
  it('counts the caps of a text and a file name in characters: astral characters up to the cap pass, one more does not', () => {
    const emoji = '😀';
    const longest = `${emoji.repeat(MCP_MESSAGE_TEXT_LENGTH)}${MCP_TEXT_CONTINUES_SUFFIX}`;
    const parsed = (change: Record<string, unknown>) => getTicketConversationToolResultSchema.safeParse({ ...result, messages: [{ ...message, ...change }] }).success;

    expect(parsed({ text: longest, truncated: true })).toBe(true);
    expect(parsed({ text: `${emoji}${longest}`, truncated: true })).toBe(false);
    expect(parsed({ attachments: [emoji.repeat(MCP_ATTACHMENT_NAME_LENGTH)] })).toBe(true);
    expect(parsed({ attachments: [emoji.repeat(MCP_ATTACHMENT_NAME_LENGTH + 1)] })).toBe(false);
    // A character outside the BMP is two UTF-16 units: a cap in units would refuse half the longest text the use case writes.
    expect(parsed({ text: `${'x'.repeat(MCP_MESSAGE_TEXT_LENGTH - 1)}${emoji}${MCP_TEXT_CONTINUES_SUFFIX}`, truncated: true })).toBe(true);
    expect(parsed({ attachments: [`${'x'.repeat(MCP_ATTACHMENT_NAME_LENGTH - 1)}${emoji}`] })).toBe(true);
  });

  it('answers at most the messages of the ADR', () => {
    expect(getTicketConversationToolResultSchema.safeParse({ ...result, messages: Array.from({ length: MCP_CONVERSATION_MESSAGES + 1 }, () => message) }).success).toBe(false);
  });

  it('offers the two OAuth scopes of the conversation beside the facts (ADR-0104 §2)', () => {
    expect(MCP_OAUTH_SCOPES.slice(0, 3)).toEqual(['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes']);
  });
});

describe('the get_escalation_dialogue tool (ADR-0104 §5)', () => {
  it('takes the exact number of a ticket, and nothing else', () => {
    expect(getEscalationDialogueToolArgumentsSchema.parse({ number: 'IBU-1042' })).toEqual({ number: 'IBU-1042' });
    for (const args of [{ number: 'ibu-1042' }, {}, { number: 'IBU-1042', escalationId: 'x' }, { number: 'IBU-1042', limit: 50 }]) {
      expect(getEscalationDialogueToolArgumentsSchema.safeParse(args).success).toBe(false);
    }
  });

  it('keeps the caps of the ADR: 5 escalations, 8 steps each, 1,000 characters of text', () => {
    expect([MCP_DIALOGUE_ESCALATIONS, MCP_DIALOGUE_STEPS, MCP_DIALOGUE_STEP_TEXT_LENGTH]).toEqual([5, 8, 1000]);
  });

  const step = { kind: 'OPENED', side: 'HELP_DESK', at: '2026-11-25T10:00:00.000Z', text: 'Charge twice', truncated: false };
  const escalation = { state: 'IN_PROGRESS', team: 'Billing L2', level: 2, openedAt: '2026-11-25T10:00:00.000Z', closedAt: null, steps: [step], earlierSteps: 0, url: null };
  const result = { number: 'IBU-1', escalations: [escalation], moreEscalations: 0, url: null };

  it('answers each escalation as facts with its steps, each with its kind, side, instant and text; anything else is stripped', () => {
    const parsed = getEscalationDialogueToolResultSchema.parse({
      ...result,
      escalations: [{ ...escalation, assignee: 'Ada', openedBy: 'Grace', steps: [{ ...step, authorId: 'x', authorName: 'Grace', attachments: ['a.pdf'] }] }],
      subject: 'secret',
    });
    expect(parsed).toEqual(result);
  });

  it.each([
    ['a step kind outside the ADR', { kind: 'TAKEN' }],
    ['a side that does not exist', { side: 'CUSTOMER' }],
    ['a text longer than the cap plus its continuation suffix', { text: 'x'.repeat(MCP_DIALOGUE_STEP_TEXT_LENGTH + MCP_TEXT_CONTINUES_SUFFIX.length + 1) }],
  ])('refuses %s', (_, change) => {
    expect(getEscalationDialogueToolResultSchema.safeParse({ ...result, escalations: [{ ...escalation, steps: [{ ...step, ...change }] }] }).success).toBe(false);
  });

  it('takes every step kind of the ADR, a side the read could not tell, and a text cut at the cap with its suffix, counted in characters', () => {
    const kinds = ['OPENED', 'INFORMATION_REQUESTED', 'INFORMATION_PROVIDED', 'REDIRECTED', 'RESOLVED', 'RETURNED', 'ESCALATION_NOTE'];
    const steps = kinds.map((kind) => ({ ...step, kind }));
    expect(getEscalationDialogueToolResultSchema.safeParse({ ...result, escalations: [{ ...escalation, steps }] }).success).toBe(true);
    const longest = `${'😀'.repeat(MCP_DIALOGUE_STEP_TEXT_LENGTH)}${MCP_TEXT_CONTINUES_SUFFIX}`;
    expect(getEscalationDialogueToolResultSchema.safeParse({ ...result, escalations: [{ ...escalation, steps: [{ ...step, side: null, text: longest, truncated: true }] }] }).success).toBe(true);
    expect(getEscalationDialogueToolResultSchema.safeParse({ ...result, escalations: [{ ...escalation, steps: [{ ...step, side: null, text: `😀${longest}`, truncated: true }] }] }).success).toBe(false);
  });

  it('answers at most the escalations and the steps of the ADR', () => {
    expect(getEscalationDialogueToolResultSchema.safeParse({ ...result, escalations: Array.from({ length: MCP_DIALOGUE_ESCALATIONS + 1 }, () => escalation) }).success).toBe(false);
    expect(getEscalationDialogueToolResultSchema.safeParse({ ...result, escalations: [{ ...escalation, steps: Array.from({ length: MCP_DIALOGUE_STEPS + 1 }, () => step) }] }).success).toBe(false);
  });

  it('offers its own OAuth scope after the conversation scopes (ADR-0104 §2)', () => {
    expect(MCP_OAUTH_SCOPES.slice(0, 4)).toEqual(['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes', 'mcp:escalation-dialogue']);
  });
});

describe('the ticket data of get_ticket (ADR-0104 §5)', () => {
  const facts = {
    number: 'IBU-1',
    product: 'Billing',
    subject: null,
    contact: { name: 'Jane', company: null },
    status: { name: null, category: 'OPEN' },
    priority: 'NORMAL',
    topic: null,
    assignee: null,
    sla: null,
    url: null,
    escalations: [],
    related: [],
    moreRelated: false,
  };
  const field = { key: 'plan', label: 'Plan', type: 'SELECT', value: 'Pro', truncated: false };
  const ticketData = { tags: ['Churn risk'], moreTags: 0, companyTags: ['Enterprise'], moreCompanyTags: 3, fields: [field], moreFields: 0 };
  const parsed = (change: Record<string, unknown>) => getTicketToolResultSchema.safeParse({ ...facts, ticketData: { ...ticketData, ...change } }).success;

  it('keeps the caps of the ADR: 20 tags of each kind cut at 60 characters, 20 fields, labels at 60 and values at 500', () => {
    expect([MCP_TICKET_DATA_TAGS, MCP_TAG_NAME_LENGTH, MCP_TICKET_DATA_FIELDS, MCP_FIELD_LABEL_LENGTH, MCP_FIELD_VALUE_LENGTH]).toEqual([20, 60, 20, 60, 500]);
  });

  it('answers the facts without ticket data, and the ticket data with its tags and fields; anything else is stripped', () => {
    expect(getTicketToolResultSchema.parse(facts)).toEqual(facts);
    expect(getTicketToolResultSchema.parse({ ...facts, ticketData: { ...ticketData, fields: [{ ...field, fieldId: 'x', trust: 'PAGE' }], systemContext: 'secret' } })).toEqual({ ...facts, ticketData });
  });

  it('counts every cap in characters (code points)', () => {
    expect(parsed({ tags: ['😀'.repeat(MCP_TAG_NAME_LENGTH)] })).toBe(true);
    expect(parsed({ tags: ['😀'.repeat(MCP_TAG_NAME_LENGTH + 1)] })).toBe(false);
    expect(parsed({ companyTags: ['x'.repeat(MCP_TAG_NAME_LENGTH + 1)] })).toBe(false);
    expect(parsed({ fields: [{ ...field, label: '😀'.repeat(MCP_FIELD_LABEL_LENGTH + 1) }] })).toBe(false);
    expect(parsed({ fields: [{ ...field, value: `${'😀'.repeat(MCP_FIELD_VALUE_LENGTH)}${MCP_TEXT_CONTINUES_SUFFIX}`, truncated: true }] })).toBe(true);
    expect(parsed({ fields: [{ ...field, value: `😀${'😀'.repeat(MCP_FIELD_VALUE_LENGTH)}${MCP_TEXT_CONTINUES_SUFFIX}`, truncated: true }] })).toBe(false);
  });

  it('answers at most the tags and fields of the ADR, and only the field types of ADR-0118', () => {
    expect(parsed({ tags: Array.from({ length: MCP_TICKET_DATA_TAGS + 1 }, () => 'x') })).toBe(false);
    expect(parsed({ companyTags: Array.from({ length: MCP_TICKET_DATA_TAGS + 1 }, () => 'x') })).toBe(false);
    expect(parsed({ fields: Array.from({ length: MCP_TICKET_DATA_FIELDS + 1 }, () => field) })).toBe(false);
    expect(parsed({ fields: [{ ...field, type: 'CONTEXT' }] })).toBe(false);
  });

  it('offers its own OAuth scope after the escalation dialogue (ADR-0104 §2), mcp:attachments after them (ADR-0157 §1) and one per action group of ADR-0156 §7', () => {
    expect(MCP_OAUTH_SCOPES).toEqual(['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes', 'mcp:escalation-dialogue', 'mcp:ticket-data', 'mcp:attachments', 'mcp:reply', 'mcp:edit', 'mcp:note', 'mcp:escalate', 'mcp:linear']);
  });
});

describe('the list_ticket_fields tool (ADR-0104 §5)', () => {
  it('takes one product by its ticket prefix, and nothing else', () => {
    expect(listTicketFieldsToolArgumentsSchema.parse({ product: 'IBU' })).toEqual({ product: 'IBU' });
    for (const args of [{}, { product: 'ibu' }, { product: 'IBU', limit: 5 }, { product: ['IBU', 'BIL'] }, { product: 'IBU-1' }]) {
      expect(listTicketFieldsToolArgumentsSchema.safeParse(args).success).toBe(false);
    }
  });

  it('keeps the caps of the ADR: 100 tags, 50 options of a field and 200 in all, labels at 60', () => {
    expect([MCP_CATALOG_TAGS, MCP_FIELD_OPTIONS, MCP_CATALOG_OPTIONS, MCP_OPTION_LABEL_LENGTH]).toEqual([100, 50, 200, 60]);
  });

  const field = { key: 'plan', label: 'Plan', type: 'SELECT', operators: ['is'], options: [{ value: 'pro', label: 'Pro' }], moreOptions: 0 };
  const result = { product: 'IBU', tags: ['VIP'], moreTags: 0, fields: [field], url: null };
  const parsed = (change: Record<string, unknown>, fieldChange: Record<string, unknown> = {}) =>
    listTicketFieldsToolResultSchema.safeParse({ ...result, ...change, fields: [{ ...field, ...fieldChange }] }).success;

  it('answers the tags and the fields with their operators and options; anything else is stripped', () => {
    expect(listTicketFieldsToolResultSchema.parse({ ...result, fields: [{ ...field, fieldId: 'x', sharedWithIntegrations: true }], productId: 'y' })).toEqual(result);
  });

  it('refuses what is outside the caps or the vocabulary', () => {
    expect(parsed({ tags: Array.from({ length: MCP_CATALOG_TAGS + 1 }, () => 'x') })).toBe(false);
    expect(parsed({}, { options: Array.from({ length: MCP_FIELD_OPTIONS + 1 }, () => ({ value: 'v', label: 'l' })) })).toBe(false);
    expect(parsed({}, { options: [{ value: 'v', label: '😀'.repeat(MCP_OPTION_LABEL_LENGTH + 1) }] })).toBe(false);
    expect(parsed({}, { options: [{ value: 'v', label: '😀'.repeat(MCP_OPTION_LABEL_LENGTH) }] })).toBe(true);
    expect(parsed({}, { operators: ['contains'] })).toBe(false);
  });
});

describe('the ticket data filters of search_tickets (ADR-0104 §6)', () => {
  const parsed = (args: unknown) => searchTicketsWithTicketDataToolArgumentsSchema.safeParse(args).success;

  it('takes tags, company tags and field clauses with the operators of the inbox, within one product', () => {
    const args = { product: 'IBU', tags: ['VIP'], companyTags: ['Churn risk'], fields: [{ key: 'plan', op: 'is', value: 'pro' }, { key: 'seats', op: 'gte', value: '10' }] };
    expect(searchTicketsWithTicketDataToolArgumentsSchema.parse(args)).toEqual(args);
    expect(parsed({ statusCategories: ['OPEN'] })).toBe(true);
  });

  it.each([
    ['a tag without the product', { tags: ['VIP'] }],
    ['a company tag without the product', { companyTags: ['VIP'] }],
    ['a field clause without the product', { fields: [{ key: 'plan', op: 'is', value: 'pro' }] }],
    ['an operator the inbox does not have', { product: 'IBU', fields: [{ key: 'plan', op: 'contains', value: 'pro' }] }],
    ['an empty value', { product: 'IBU', fields: [{ key: 'plan', op: 'is', value: '' }] }],
    ['a value longer than an option value', { product: 'IBU', fields: [{ key: 'plan', op: 'is', value: 'x'.repeat(101) }] }],
    ['a key that is not one', { product: 'IBU', fields: [{ key: 'pl an', op: 'is', value: 'pro' }] }],
    ['a field id in place of its key', { product: 'IBU', fields: [{ fieldId: 'x', op: 'is', value: 'pro' }] }],
    ['an empty list of tags', { product: 'IBU', tags: [] }],
    ['a tag name longer than a name', { product: 'IBU', tags: ['x'.repeat(61)] }],
    ['more tags than the cap', { product: 'IBU', tags: Array.from({ length: 21 }, () => 'x') }],
    ['free text under a key that is not `text` (ADR-0104 §6: the text is its own argument)', { product: 'IBU', q: 'Las Condes' }],
  ])('refuses %s', (_, args) => {
    expect(parsed(args)).toBe(false);
  });

  it('keeps the base schema without them, for a caller who may not receive the ticket data', () => {
    expect(searchTicketsToolArgumentsSchema.safeParse({ product: 'IBU', tags: ['VIP'] }).success).toBe(false);
  });
});

describe('the count_tickets tool arguments (ADR-0128 §3, §4)', () => {
  it('takes the closed filters of search_tickets, the date ranges and a group, and none at all', () => {
    const all = {
      product: 'IBU',
      statusCategories: ['OPEN'],
      assignedToMe: true,
      priorities: ['URGENT'],
      breached: true,
      slaAtRisk: false,
      company: 'Acme SpA',
      contactEmail: 'jane@example.com',
      createdFrom: '2026-11-01T00:00:00-03:00',
      createdTo: '2026-12-01T00:00:00-03:00',
      solvedFrom: '2026-11-01T00:00:00Z',
      solvedTo: '2026-12-01T00:00:00Z',
      groupBy: 'createdWeek',
    };
    expect(countTicketsToolArgumentsSchema.parse(all)).toEqual(all);
    expect(countTicketsToolArgumentsSchema.parse({})).toEqual({});
  });

  it.each(MCP_COUNT_GROUPS)('takes %s as a group', (groupBy) => {
    expect(countTicketsToolArgumentsSchema.parse({ groupBy })).toEqual({ groupBy });
  });

  it('names the four period groups, the ones that need the range of their date', () => {
    expect(MCP_COUNT_PERIOD_GROUPS).toEqual(['createdWeek', 'createdMonth', 'solvedWeek', 'solvedMonth']);
  });

  it.each([
    ['a text', { text: 'invoice' }],
    ['a number', { number: 'IBU-1042' }],
    ['a page size', { limit: 10 }],
    ['a cursor', { cursor: 'abc' }],
    ['a group that is not one', { groupBy: 'company' }],
    ['a group by day', { groupBy: 'createdDay' }],
    ['two groups', { groupBy: ['priority', 'topic'] }],
    ['a date alone', { createdFrom: '2026-11-01' }],
    ['an instant without its offset', { solvedTo: '2026-11-01T00:00:00' }],
    ['a ticket data filter in the narrow schema', { product: 'IBU', tags: ['VIP'] }],
    ['an unknown key', { q: 'invoice' }],
  ])('refuses %s', (_name, args) => {
    expect(countTicketsToolArgumentsSchema.safeParse(args).success).toBe(false);
  });

  it('takes the ticket data filters in the wide schema, within one product, as search_tickets does', () => {
    const args = { product: 'IBU', tags: ['VIP'], companyTags: ['Churn risk'], fields: [{ key: 'plan', op: 'is', value: 'pro' }], groupBy: 'priority' };
    expect(countTicketsWithTicketDataToolArgumentsSchema.parse(args)).toEqual(args);
    expect(countTicketsWithTicketDataToolArgumentsSchema.safeParse({ tags: ['VIP'] }).success).toBe(false);
    expect(countTicketsWithTicketDataToolArgumentsSchema.safeParse({ product: 'IBU', limit: 5 }).success).toBe(false);
    expect(countTicketsWithTicketDataToolArgumentsSchema.safeParse({ groupBy: 'topic' }).success).toBe(true);
  });
});

describe('the count_tickets tool result (ADR-0128 §3, §4)', () => {
  it('answers the total with its cap flag, the zone and the link, and no groups without a group', () => {
    const parsed = countTicketsToolResultSchema.parse({ total: { count: 42, capped: false }, timeZone: 'UTC', url: null });
    expect(parsed).toEqual({ total: { count: 42, capped: false }, timeZone: 'UTC', url: null });
  });

  it('answers a count per group with its label, its product when it has one and its start for a period', () => {
    const parsed = countTicketsToolResultSchema.parse({
      total: { count: 3, capped: false },
      groups: [
        { label: 'Billing', product: 'IBU iBuilder', count: 2, capped: false },
        { label: null, count: 0, capped: false },
        { label: '2026-11-02', start: '2026-11-02T03:00:00.000Z', count: 1, capped: false },
      ],
      timeZone: 'America/Santiago',
      url: 'https://panel.example/inbox',
    });
    expect(parsed.groups).toHaveLength(3);
    expect(parsed.groups?.[2]?.start).toBe('2026-11-02T03:00:00.000Z');
  });

  it('keeps the cap of a count, refuses a negative one and drops what it does not declare', () => {
    expect(MCP_TICKET_COUNT_CAP).toBe(1000);
    const base = { total: { count: MCP_TICKET_COUNT_CAP, capped: true }, timeZone: 'UTC', url: null };
    expect(countTicketsToolResultSchema.safeParse(base).success).toBe(true);
    expect(countTicketsToolResultSchema.safeParse({ ...base, total: { count: MCP_TICKET_COUNT_CAP + 1, capped: true } }).success).toBe(false);
    expect(countTicketsToolResultSchema.safeParse({ ...base, total: { count: -1, capped: false } }).success).toBe(false);
    expect(countTicketsToolResultSchema.parse({ ...base, email: 'jane@example.com' })).not.toHaveProperty('email');
  });

  it('reply_to_ticket: takes a number and a non-empty text of the panel\'s largest length, and nothing else (ADR-0153 §1)', () => {
    expect(replyToTicketToolArgumentsSchema.parse({ ticket: 'IBU-1042', body: 'Hello' })).toEqual({ ticket: 'IBU-1042', body: 'Hello' });
    expect(replyToTicketToolArgumentsSchema.safeParse({ ticket: 'IBU-1042', body: 'x'.repeat(25_000) }).success).toBe(true);
    for (const args of [
      { ticket: 'IBU-1042', body: '' },
      { ticket: 'IBU-1042', body: 'x'.repeat(25_001) },
      { ticket: 'ibu-1042', body: 'Hello' },
      { body: 'Hello' },
      { ticket: 'IBU-1042', body: 'Hello', attachmentIds: [] },
      { ticket: 'IBU-1042', body: 'Hello', cc: { add: ['a@example.com'] } },
      { ticket: 'IBU-1042', body: 'Hello', statusId: 'x' },
    ]) {
      expect(replyToTicketToolArgumentsSchema.safeParse(args).success).toBe(false);
    }
  });

  it('reply_to_ticket: answers facts only', () => {
    const facts = { ticket: 'IBU-1042', messageId: '00000000-0000-7000-8000-0000000000a1', sendAt: '2026-12-15T12:01:00.000Z', url: null };
    expect(replyToTicketToolResultSchema.parse({ ...facts, body: 'Secret', email: 'jane@example.com' })).toEqual(facts);
  });
  it('get_ticket_options: takes the exact ticket number and nothing else (ADR-0156 §2)', () => {
    expect(getTicketOptionsToolArgumentsSchema.parse({ ticket: 'IBU-1042' })).toEqual({ ticket: 'IBU-1042' });
    for (const args of [{}, { ticket: 'ibu-1042' }, { ticket: 'IBU-1042', product: 'IBU' }]) {
      expect(getTicketOptionsToolArgumentsSchema.safeParse(args).success).toBe(false);
    }
  });

  it('get_ticket_options: answers ids and names by group, never an e-mail, and a group the caller may not use is null (ADR-0156 §2)', () => {
    const id = '00000000-0000-7000-8000-0000000000b1';
    const base = { ticket: 'IBU-1', edit: null, ticketData: null, escalate: null, url: null };
    expect(getTicketOptionsToolResultSchema.safeParse(base).success).toBe(true);
    const full = {
      ...base,
      edit: { statuses: [{ id, name: 'Open' }], topics: [{ id, name: 'Billing' }], priorities: [{ id: 'HIGH', name: 'High' }], assignees: [{ id, name: 'Ada' }] },
      ticketData: { tags: [{ id, name: 'vip' }], moreTags: 0, fields: [{ key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'pro', label: 'Pro' }], moreOptions: 0 }] },
      escalate: { teams: [{ id, name: 'Billing L2' }] },
    };
    expect(getTicketOptionsToolResultSchema.safeParse(full).success).toBe(true);
    const parsed = getTicketOptionsToolResultSchema.parse({ ...full, edit: { ...full.edit, assignees: [{ id, name: 'Ada', email: 'ada@example.com' }] } });
    expect(parsed.edit?.assignees[0]).not.toHaveProperty('email');
    expect(getTicketOptionsToolResultSchema.safeParse({ ...full, ticketData: { ...full.ticketData, fields: [{ ...full.ticketData.fields[0], type: 'FILE' }] } }).success).toBe(false);
  });

  it('update_ticket: takes the ticket and at least one change, each of the closed shapes, and nothing else (ADR-0156 §3)', () => {
    const id = '00000000-0000-7000-8000-0000000000b1';
    expect(updateTicketToolArgumentsSchema.parse({ ticket: 'IBU-1042', priority: 'HIGH' })).toEqual({ ticket: 'IBU-1042', priority: 'HIGH' });
    expect(updateTicketToolArgumentsSchema.safeParse({ ticket: 'IBU-1042', assigneeId: null }).success).toBe(true);
    expect(
      updateTicketToolArgumentsSchema.safeParse({
        ticket: 'IBU-1042',
        statusId: id,
        topicId: id,
        assigneeId: id,
        priority: 'LOW',
        tags: { add: [id], remove: [id] },
        fields: { plan: 'pro', seats: 3, vip: true, areas: ['a', 'b'], notes: null },
      }).success,
    ).toBe(true);
    for (const args of [
      { ticket: 'IBU-1042' },
      { ticket: 'IBU-1042', tags: {} },
      { ticket: 'IBU-1042', fields: {} },
      { priority: 'HIGH' },
      { ticket: 'IBU-1042', priority: 'CRITICAL' },
      { ticket: 'IBU-1042', statusId: 'closed' },
      { ticket: 'IBU-1042', assigneeId: 'ada' },
      { ticket: 'IBU-1042', tags: { add: ['x'] } },
      { ticket: 'IBU-1042', tags: { add: Array.from({ length: 51 }, () => id) } },
      { ticket: 'IBU-1042', fields: { plan: { value: 'a', label: 'A' } } },
      { ticket: 'IBU-1042', fields: { 'bad key': 'x' } },
      { ticket: 'IBU-1042', fields: { plan: 'x'.repeat(1001) } },
      { ticket: 'IBU-1042', priority: 'HIGH', subject: 'x' },
    ]) {
      expect(updateTicketToolArgumentsSchema.safeParse(args).success, JSON.stringify(args)).toBe(false);
    }
  });

  it('update_ticket: answers the number, the changes applied, the one refused with its closed reason and the link (ADR-0156 §3)', () => {
    const ok = { ticket: 'IBU-1042', applied: ['priority', 'topic'], refused: null, url: null };
    expect(updateTicketToolResultSchema.parse(ok)).toEqual(ok);
    const refused = { ...ok, refused: { change: 'status', reason: 'closed_status', message: 'The assistant cannot move a ticket to a closed status.' } };
    expect(updateTicketToolResultSchema.safeParse(refused).success).toBe(true);
    expect(updateTicketToolResultSchema.safeParse({ ...ok, applied: ['subject'] }).success).toBe(false);
    expect(updateTicketToolResultSchema.safeParse({ ...refused, refused: { ...refused.refused, reason: 'because' } }).success).toBe(false);
    expect(updateTicketToolResultSchema.parse({ ...ok, body: 'secret' })).not.toHaveProperty('body');
  });
  it('add_internal_note: takes the number and a Markdown text of the panel\'s largest length, and nothing else (ADR-0156 §4)', () => {
    expect(addInternalNoteToolArgumentsSchema.parse({ ticket: 'IBU-1042', body: 'Checked **billing**' })).toEqual({ ticket: 'IBU-1042', body: 'Checked **billing**' });
    expect(addInternalNoteToolArgumentsSchema.safeParse({ ticket: 'IBU-1042', body: 'x'.repeat(25_000) }).success).toBe(true);
    for (const args of [
      { ticket: 'IBU-1042', body: '' },
      { ticket: 'IBU-1042', body: 'x'.repeat(25_001) },
      { ticket: 'ibu-1042', body: 'Hi' },
      { ticket: 'IBU-1042', body: 'Hi', attachmentIds: [] },
      { ticket: 'IBU-1042', body: 'Hi', visibility: 'PUBLIC' },
    ]) {
      expect(addInternalNoteToolArgumentsSchema.safeParse(args).success, JSON.stringify(args)).toBe(false);
    }
    const id = '00000000-0000-7000-8000-0000000000b1';
    expect(addInternalNoteToolResultSchema.parse({ ticket: 'IBU-1', noteId: id, url: null, body: 'secret' })).toEqual({ ticket: 'IBU-1', noteId: id, url: null });
  });

  it('escalate_ticket: takes a team id, a reason up to 1000 and a summary up to 5000 characters, and nothing else (ADR-0156 §5)', () => {
    const teamId = '00000000-0000-7000-8000-0000000000b1';
    const ok = { ticket: 'IBU-1042', teamId, reason: 'Needs billing', summary: 'The customer was charged twice' };
    expect(escalateTicketToolArgumentsSchema.parse(ok)).toEqual(ok);
    expect(escalateTicketToolArgumentsSchema.parse({ ...ok, reason: '  padded  ' }).reason).toBe('padded');
    for (const args of [
      { ...ok, teamId: 'Billing L2' },
      { ...ok, reason: '' },
      { ...ok, reason: 'x'.repeat(1001) },
      { ...ok, summary: ' ' },
      { ...ok, summary: 'x'.repeat(5001) },
      { ...ok, extra: 1 },
      { ticket: 'IBU-1042', teamId, reason: 'r' },
    ]) {
      expect(escalateTicketToolArgumentsSchema.safeParse(args).success, JSON.stringify(args)).toBe(false);
    }
    expect(escalateTicketToolResultSchema.safeParse({ ticket: 'IBU-1', escalationId: teamId, team: { id: teamId, name: 'Billing L2' }, url: null }).success).toBe(true);
  });

  it('open_linear_issue: takes the number alone and answers whether it created the issue, its identifier and address (ADR-0156 §6)', () => {
    expect(openLinearIssueToolArgumentsSchema.parse({ ticket: 'IBU-1042' })).toEqual({ ticket: 'IBU-1042' });
    expect(openLinearIssueToolArgumentsSchema.safeParse({ ticket: 'IBU-1042', teamId: 'x' }).success).toBe(false);
    const result = { ticket: 'IBU-1042', created: false, issue: { identifier: 'ENG-123', url: 'https://linear.app/x/issue/ENG-123' } };
    expect(openLinearIssueToolResultSchema.parse({ ...result, token: 'secret' })).toEqual(result);
    expect(openLinearIssueToolResultSchema.safeParse({ ...result, created: 'yes' }).success).toBe(false);
  });
});
