import { describe, expect, it } from 'vitest';
import {
  configureMcpClientsRequestSchema,
  getTicketToolArgumentsSchema,
  getTicketToolResultSchema,
  listMyEscalationsToolArgumentsSchema,
  listMyEscalationsToolResultSchema,
  MCP_CLIENT_IDS,
  MCP_TOOL_ROWS,
  mcpClientsSchema,
  searchTicketsToolArgumentsSchema,
  searchTicketsToolResultSchema,
} from '../index.js';

describe('the MCP clients setting (ADR-0103 §6)', () => {
  it('knows the Slackbot client only, for now', () => {
    expect(MCP_CLIENT_IDS).toEqual(['slackbot', 'claude']);
  });

  const standing = (enabled: boolean, available: boolean) => ({ client: 'slackbot', enabled, available, unavailableReason: available ? null : 'SLACK_NOT_CONNECTED' });

  it('reads the enabled clients, when the list last changed (null: never set, so none) and where each known client stands', () => {
    expect(mcpClientsSchema.safeParse({ clients: [], updatedAt: null, catalog: [standing(false, false)] }).success).toBe(true);
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'slackbot', conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false }], updatedAt: '2026-11-07T10:00:00.000Z', catalog: [standing(true, true)] }).success).toBe(true);
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'slackbot', conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false }], updatedAt: '2026-11-07T10:00:00.000Z', catalog: [standing(true, false)] }).success).toBe(true);
  });

  it('says, for each enabled client, every one of the four content permissions of ADR-0104 §7', () => {
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'claude', conversation: false, internalNotes: true, escalationDialogue: false, ticketData: false }], updatedAt: null, catalog: [] }).success).toBe(true);
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'claude' }], updatedAt: null, catalog: [] }).success).toBe(false);
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'claude', conversation: false, internalNotes: true, escalationDialogue: false }], updatedAt: null, catalog: [] }).success).toBe(false);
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
    ['an unknown client', { clients: [{ client: 'chatgpt' }] }],
    ['the same client twice', { clients: [{ client: 'slackbot' }, { client: 'slackbot' }] }],
    ['a client as a bare name', { clients: ['slackbot'] }],
    ['a content permission that is not a flag', { clients: [{ client: 'slackbot', conversation: 'yes' }] }],
    ['a content kind ADR-0104 does not have', { clients: [{ client: 'slackbot', attachments: true }] }],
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

describe('the search_tickets tool arguments (ADR-0077 §2): closed filters, never text', () => {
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
    ['a page size', { limit: 50 }],
    ['a cursor', { cursor: 'abc' }],
    ['an empty company', { company: '   ' }],
    ['a company name longer than any company', { company: 'a'.repeat(201) }],
    ['an e-mail without an at sign', { contactEmail: 'jane.example.com' }],
    ['an e-mail with a display name', { contactEmail: 'Jane <jane@example.com>' }],
    ['an e-mail longer than any address', { contactEmail: `${'a'.repeat(250)}@example.com` }],
  ])('refuses %s', (_, args) => {
    expect(searchTicketsToolArgumentsSchema.safeParse(args).success).toBe(false);
  });

  const row = {
    number: 'IBU-1', product: 'iBuilder', subject: null, contact: { name: 'Jane', company: null }, status: { name: 'Abierto', category: 'OPEN' }, priority: 'HIGH',
    topic: null, assignee: null, sla: null, url: null,
  };

  it('answers at most the rows of the ADR, as facts: anything else is stripped', () => {
    const parsed = searchTicketsToolResultSchema.parse({ tickets: [{ ...row, email: 'jane@example.com', excerpt: 'secret' }], url: null });
    expect(parsed).toEqual({ tickets: [row], url: null });
    expect(MCP_TOOL_ROWS).toBe(10);
    expect(searchTicketsToolResultSchema.safeParse({ tickets: Array.from({ length: MCP_TOOL_ROWS + 1 }, () => row), url: null }).success).toBe(false);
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
