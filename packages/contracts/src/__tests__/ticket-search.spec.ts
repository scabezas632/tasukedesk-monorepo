import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { chooseTicketSearchEngineRequestSchema, searchTicketsRequestSchema, ticketSearchEngineViewSchema, ticketSearchPageSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000c1';
/** A text no issue may carry back: the search text is personal data (ADR-0082 §7). */
const CANARY = 'canary-search-text';

describe('searchTicketsRequestSchema (POST /v1/tickets/search, ADR-0082 §5: a read whose text travels in the body)', () => {
  it('takes the text trimmed and in NFC, with no filter and no page', () => {
    expect(searchTicketsRequestSchema.parse({ q: '  factura  ' })).toEqual({ q: 'factura' });
    expect(searchTicketsRequestSchema.parse({ q: 'Facturación' }).q).toBe('Facturación');
  });

  it('counts the length in characters (code points), not in UTF-16 units', () => {
    expect(searchTicketsRequestSchema.safeParse({ q: '😀😀😀' }).success).toBe(true); // 3 characters, 6 units
    expect(searchTicketsRequestSchema.safeParse({ q: '😀'.repeat(200) }).success).toBe(true); // 200 characters, 400 units
    expect(searchTicketsRequestSchema.safeParse({ q: '😀'.repeat(201) }).success).toBe(false);
  });

  it('takes the filters of the list, as JSON values, and the page', () => {
    const body = {
      q: 'factura',
      productId: ID,
      ownerTeamId: [ID],
      statusCategory: ['OPEN', 'NEW'],
      statusId: ID,
      assignee: ['me', 'unassigned', ID],
      priority: ['HIGH'],
      source: ['EMAIL', 'API'],
      topicId: [ID],
      topicScope: 'subtree',
      tagId: [ID],
      companyTagId: [ID],
      companyId: ID,
      contactId: ID,
      discarded: false,
      breached: true,
      slaAtRisk: true,
      slaAtRiskOnly: true,
      syncRole: 'PENDING_COMMUNICATION',
      bulletinId: 'none',
      cursor: 'abc',
      pageSize: 50,
    };
    expect(searchTicketsRequestSchema.parse(body)).toEqual(body);
  });

  it.each([
    ['no text', {}],
    ['a text of 2 characters once trimmed', { q: '  ab  ' }],
    ['a text of 201 characters', { q: 'a'.repeat(201) }],
    ['a text that is not text', { q: 42 }],
    ['the order of the inbox (a search is by relevance)', { q: 'factura', sort: 'newest' }],
    ['the exact number (its own path)', { q: 'factura', number: 'AAA-1' }],
    ['the Zendesk number (its own path)', { q: 'factura', zendeskNumber: '12345' }],
    ['the limit of the list (a search has pageSize)', { q: 'factura', limit: 10 }],
    ['a page of 0', { q: 'factura', pageSize: 0 }],
    ['a page of 51', { q: 'factura', pageSize: 51 }],
    ['a page that is text', { q: 'factura', pageSize: '10' }],
    ['a flag as the word of a query string', { q: 'factura', breached: 'true' }],
    ['a field nobody declared', { q: 'factura', email: 'jane@acme.example.com' }],
    ['an empty cursor', { q: 'factura', cursor: '' }],
  ])('refuses %s', (_, body) => {
    expect(searchTicketsRequestSchema.safeParse(body).success).toBe(false);
  });

  // ADR-0082 §7: a refused text never comes back, in the message of an issue nor anywhere in it (the Problem's errors[] carry the issue's message).
  it.each([
    ['too short', 'zq'],
    ['too long', `${CANARY}${'x'.repeat(200)}`],
  ])('never repeats a refused text that is %s', (_, q) => {
    const parsed = searchTicketsRequestSchema.safeParse({ q });
    expect(parsed.success).toBe(false);
    const issues = parsed.error?.issues ?? [];
    expect(issues.map((issue) => issue.path)).toEqual([['q']]);
    const said = JSON.stringify(issues.map(({ message, code, path }) => ({ message, code, path })));
    expect(said).not.toContain(q.slice(0, 18));
    expect(said).not.toContain('"zq"');
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(searchTicketsRequestSchema)?.id).toBe('SearchTicketsRequest');
  });
});

describe('ticketSearchPageSchema (a page of the matches, as rows of the list)', () => {
  const row = {
    id: ID,
    number: 'AAA-1',
    productId: ID,
    ownerTeamId: ID,
    assigneeId: null,
    statusId: ID,
    statusCategory: 'NEW',
    priority: 'NORMAL',
    topicId: null,
    source: 'API',
    contact: { contactId: ID, displayName: 'Jane Doe', companyId: null },
    createdAt: '2026-10-23T12:00:00.000Z',
    lastMessageAt: '2026-10-23T12:00:00.000Z',
    messageCount: 1,
    subject: null,
    excerpt: 'Hola',
    discard: null,
    workflowVersion: 1,
    tagIds: [],
    companyTagIds: [ID],
  };

  it('carries the rows, where the next page begins and what the answer says of itself', () => {
    const page = { items: [row], nextCursor: 'abc', degraded: true, truncated: false };
    expect(ticketSearchPageSchema.parse(page)).toEqual(page);
    expect(ticketSearchPageSchema.parse({ items: [], degraded: false, truncated: true })).toEqual({ items: [], degraded: false, truncated: true });
  });

  it('strips what it does not declare, in the page and in a row', () => {
    const parsed = ticketSearchPageSchema.parse({ items: [{ ...row, pii: { email: 'jane@acme.example.com' } }], degraded: false, truncated: false, engine: 'atlas', score: 3 });
    expect(JSON.stringify(parsed)).not.toMatch(/pii|jane@|engine|score/);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(ticketSearchPageSchema)?.id).toBe('TicketSearchPage');
  });
});

describe('ticketSearchEngineViewSchema (GET|PUT /v1/ticket-search/engine, ADR-0082 §2)', () => {
  it.each(['missing', 'building', 'outdated', 'ready', 'failed', 'unknown'])('carries the engine and an Atlas index %s', (status) => {
    const view = { engine: 'atlas', atlas: { available: true, status } };
    expect(ticketSearchEngineViewSchema.parse(view)).toEqual(view);
  });

  it('strips who chose it and when: the audit trail keeps that', () => {
    const parsed = ticketSearchEngineViewSchema.parse({ engine: 'text', atlas: { available: false, status: 'missing', indexName: 'tickets_search' }, chosenBy: ID, chosenAt: '2026-10-23T12:00:00.000Z' });
    expect(parsed).toEqual({ engine: 'text', atlas: { available: false, status: 'missing' } });
  });

  // T6/T7 review (R3-viewafter-silent-catch): a catalog that could not be read says nothing of Atlas, so the panel never disables it on a transient failure.
  it('carries an availability that is not known (null), with the status unknown', () => {
    const view = { engine: 'text', atlas: { available: null, status: 'unknown' } };
    expect(ticketSearchEngineViewSchema.parse(view)).toEqual(view);
  });

  it.each(['missing', 'building', 'outdated', 'ready', 'failed'])('refuses an unknown availability with an index %s: unknown availability says nothing of the index', (status) => {
    expect(ticketSearchEngineViewSchema.safeParse({ engine: 'text', atlas: { available: null, status } }).success).toBe(false);
  });

  it('refuses an availability that is not a boolean or null', () => {
    expect(ticketSearchEngineViewSchema.safeParse({ engine: 'text', atlas: { available: 'unknown', status: 'unknown' } }).success).toBe(false);
    expect(ticketSearchEngineViewSchema.safeParse({ engine: 'text', atlas: { status: 'unknown' } }).success).toBe(false);
  });

  it('refuses an engine or a status it does not know', () => {
    expect(ticketSearchEngineViewSchema.safeParse({ engine: 'elastic', atlas: { available: true, status: 'ready' } }).success).toBe(false);
    expect(ticketSearchEngineViewSchema.safeParse({ engine: 'text', atlas: { available: true, status: 'STALE' } }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(ticketSearchEngineViewSchema)?.id).toBe('TicketSearchEngineView');
  });
});

describe('chooseTicketSearchEngineRequestSchema (PUT /v1/ticket-search/engine)', () => {
  it.each(['text', 'atlas'])('takes the engine %s', (engine) => {
    expect(chooseTicketSearchEngineRequestSchema.parse({ engine })).toEqual({ engine });
  });

  it.each([
    ['no engine', {}],
    ['an engine it does not know', { engine: 'elastic' }],
    ['a field nobody declared (STRICT: a setting)', { engine: 'text', indexName: 'other' }],
  ])('refuses %s', (_, body) => {
    expect(chooseTicketSearchEngineRequestSchema.safeParse(body).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(chooseTicketSearchEngineRequestSchema)?.id).toBe('ChooseTicketSearchEngineRequest');
  });
});
