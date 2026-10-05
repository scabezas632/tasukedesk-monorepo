import { describe, expect, it } from 'vitest';
import {
  agentTicketViewSchema,
  customerTicketViewSchema,
  messageCreatedSchema,
  openTicketRequestSchema,
  ticketMessageRequestSchema,
  ticketOpenedSchema,
  ticketViewSchema,
} from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const OTHER = '00000000-0000-7000-8000-0000000000b1';
const WHEN = '2026-06-01T12:00:00.000Z';

describe('openTicketRequestSchema (POST /v1/tickets: a customer through the widget, or a product backend with its API key)', () => {
  it('accepts the request of a customer: a body, and optionally an id of their own and a topic', () => {
    expect(openTicketRequestSchema.parse({ body: 'My invoice is wrong' })).toEqual({ body: 'My invoice is wrong' });
    expect(openTicketRequestSchema.parse({ body: 'x', externalId: 'sub-17', topicId: ID })).toEqual({ body: 'x', externalId: 'sub-17', topicId: ID });
  });

  it('accepts the requester a backend names: an address and, when it has one, a name', () => {
    expect(openTicketRequestSchema.parse({ body: 'x', requester: { email: 'jane@acme.example.com' } }).requester).toEqual({ email: 'jane@acme.example.com' });
    expect(openTicketRequestSchema.parse({ body: 'x', requester: { email: 'jane@acme.example.com', displayName: 'Jane Doe' } }).requester).toEqual({ email: 'jane@acme.example.com', displayName: 'Jane Doe' });
  });

  // The product comes from who calls (the key, the token), never from the body: a typo or an attempt is refused, not ignored.
  it.each([
    ['a product id', { productId: ID }],
    ['a product key', { productKey: ID }],
    ['a source', { source: 'WEB' }],
    ['an owner team', { ownerTeamId: OTHER }],
    ['a status', { statusId: OTHER }],
    ['a priority (not exposed in this slice)', { priority: 'URGENT' }],
    ['an unknown key', { subject: 'Hola' }],
  ])('refuses a body that carries %s: the keys are exactly the ones it declares', (_, extra) => {
    expect(openTicketRequestSchema.safeParse({ body: 'x', ...extra }).success).toBe(false);
  });

  it.each([
    ['no body', {}],
    ['an empty body', { body: '' }],
    ['a body over 20000 characters', { body: 'x'.repeat(20_001) }],
    ['a body that is not text', { body: 42 }],
    ['an empty external id', { body: 'x', externalId: '' }],
    ['an external id over 200 characters', { body: 'x', externalId: 'x'.repeat(201) }],
    ['a topic that is not a UUID', { body: 'x', topicId: 'billing' }],
    ['a requester without an address', { body: 'x', requester: { displayName: 'Jane' } }],
    ['a requester with an address over 254 characters', { body: 'x', requester: { email: `${'a'.repeat(251)}@b.c` } }],
    ['a requester name over 200 characters', { body: 'x', requester: { email: 'j@a.example.com', displayName: 'x'.repeat(201) } }],
    ['a requester with an unknown key', { body: 'x', requester: { email: 'j@a.example.com', phone: '+56 9' } }],
  ])('refuses %s', (_, body) => {
    expect(openTicketRequestSchema.safeParse(body).success).toBe(false);
  });

  it('accepts a body of exactly the maximum', () => {
    expect(openTicketRequestSchema.safeParse({ body: 'x'.repeat(20_000) }).success).toBe(true);
  });
});

describe('ticketMessageRequestSchema (a customer message, an internal note)', () => {
  it('has a body and nothing else: the visibility and the author come from the route and the caller', () => {
    expect(ticketMessageRequestSchema.parse({ body: 'hola' })).toEqual({ body: 'hola' });
    for (const extra of [{ visibility: 'PUBLIC' }, { visibility: 'INTERNAL' }, { author: ID }, { ticketId: ID }]) {
      expect(ticketMessageRequestSchema.safeParse({ body: 'x', ...extra }).success).toBe(false);
    }
  });

  it.each([[{}], [{ body: '' }], [{ body: 'x'.repeat(20_001) }], [{ body: null }]])('refuses %j', (body) => {
    expect(ticketMessageRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('what the API answers: allowlists, not mirrors (golden rules 2 and 7)', () => {
  it('answers an opened ticket with its id and its number, and strips anything else', () => {
    expect(ticketOpenedSchema.parse({ id: ID, number: 'IBU-1042', extra: 'x', email: 'jane@acme.example.com' })).toEqual({ id: ID, number: 'IBU-1042' });
    expect(messageCreatedSchema.parse({ id: ID, body: 'echo' })).toEqual({ id: ID });
  });

  const customerView = { viewer: 'CONTACT', id: ID, number: 'IBU-1', createdAt: WHEN, messages: [{ id: OTHER, author: 'CUSTOMER', body: 'hola', createdAt: WHEN }] };
  const agentView = {
    viewer: 'AGENT',
    id: ID,
    number: 'IBU-1',
    productId: ID,
    ownerTeamId: OTHER,
    assigneeId: null,
    statusId: OTHER,
    statusCategory: 'OPEN',
    workflowVersion: 1,
    priority: 'NORMAL',
    topicId: null,
    source: 'API',
    contact: { contactId: OTHER, displayName: 'Jane Doe', companyId: null },
    createdAt: WHEN,
    lastMessageAt: WHEN,
    messageCount: 2,
    messages: [{ id: OTHER, visibility: 'INTERNAL', author: { type: 'AGENT', id: ID }, body: 'note', createdAt: WHEN }],
  };

  it('tells the two views apart by `viewer`, and parses each as itself', () => {
    expect(ticketViewSchema.parse(customerView)).toEqual(customerView);
    expect(ticketViewSchema.parse(agentView)).toEqual(agentView);
    expect(customerTicketViewSchema.safeParse(agentView).success).toBe(false);
    expect(agentTicketViewSchema.safeParse(customerView).success).toBe(false);
  });

  // What a customer must never read, however the use case is changed later: the schema strips it on its way out.
  it('strips from the customer view everything that is not declared: internal notes, counters, the assignee, the team, an address', () => {
    const leaky = {
      ...customerView,
      messageCount: 9,
      lastMessageAt: WHEN,
      assigneeId: ID,
      ownerTeamId: OTHER,
      statusId: OTHER,
      email: 'jane@acme.example.com',
      messages: [{ id: OTHER, author: 'CUSTOMER', body: 'hola', createdAt: WHEN, visibility: 'INTERNAL', authorId: ID }],
    };
    expect(ticketViewSchema.parse(leaky)).toEqual(customerView);
  });

  it('keeps no address in the agent view, even if one is handed to it', () => {
    const leaky = { ...agentView, contact: { ...agentView.contact, email: 'jane@acme.example.com', phone: '+56 9' } };
    expect(JSON.stringify(ticketViewSchema.parse(leaky))).not.toContain('jane@acme');
  });

  it.each([
    ['a status category outside the six', { statusCategory: 'DISCARDED' }],
    ['a priority outside the four', { priority: 'CRITICAL' }],
    ['a source that is not an intake source', { source: 'SLACK' }],
    ['a message visibility outside the two', { messages: [{ id: OTHER, visibility: 'PRIVATE', author: { type: 'AGENT', id: ID }, body: 'x', createdAt: WHEN }] }],
  ])('refuses an agent view with %s', (_, override) => {
    expect(agentTicketViewSchema.safeParse({ ...agentView, ...override }).success).toBe(false);
  });

  it('refuses a customer view that names an author that is neither the customer nor the support', () => {
    expect(customerTicketViewSchema.safeParse({ ...customerView, messages: [{ id: OTHER, author: 'AGENT', body: 'x', createdAt: WHEN }] }).success).toBe(false);
  });
});
