import { describe, expect, it } from 'vitest';
import {
  agentTicketViewSchema,
  assignTicketRequestSchema,
  changeTicketPriorityRequestSchema,
  changeTicketSubjectRequestSchema,
  changeTicketTopicRequestSchema,
  changeTicketBulletinRequestSchema,
  changeTicketTagsRequestSchema,
  changeTicketParticipantsRequestSchema,
  ticketTagsSchema,
  customerTicketListItemSchema,
  customerOpenTicketsSchema,
  ticketParticipantsSchema,
  linkTicketCustomerCompanyRequestSchema,
  customerTicketListSchema,
  customerTicketViewSchema,
  discardTicketRequestSchema,
  listMyTicketsQuerySchema,
  listTicketsQuerySchema,
  ticketListItemSchema,
  customerMessageCreatedSchema,
  messageCreatedSchema,
  openTicketRequestSchema,
  ticketListSchema,
  ticketStatusCountsQuerySchema,
  ticketStatusCountsSchema,
  ticketAssignmentSchema,
  ticketDiscardSchema,
  ticketTransitionSchema,
  ticketMessageRequestSchema,
  ticketOpenedSchema,
  ticketViewSchema,
  transitionTicketRequestSchema,
  ticketHasOpenDependenciesProblemSchema,
  noteRequestSchema,
  replyCancelledSchema,
  replyRequestSchema,
} from '../index.js';
import { MAX_MARKDOWN_MESSAGE_BODY } from '../message-markdown.js';
import { ticketSlaSchema } from '../tickets.js';
import { triageTicketViewSchema } from '../triage.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const OTHER = '00000000-0000-7000-8000-0000000000b1';
const WHEN = '2026-06-01T12:00:00.000Z';

describe('openTicketRequestSchema (POST /v1/tickets: a customer through the widget, or a product backend with its API key)', () => {
  it('accepts the request of a customer: a body, and optionally an id of their own and a topic', () => {
    expect(openTicketRequestSchema.parse({ body: 'My invoice is wrong' })).toEqual({ body: 'My invoice is wrong' });
    expect(openTicketRequestSchema.parse({ body: 'x', externalId: 'sub-17', topicId: ID })).toEqual({ body: 'x', externalId: 'sub-17', topicId: ID });
  });

  // ADR-0116 §9: a group's widget names the alias the customer chose; the use case decides who may send one.
  it('accepts the alias a customer of a group chose, and refuses one that is not an id', () => {
    expect(openTicketRequestSchema.parse({ body: 'x', aliasId: ID, topicId: ID })).toEqual({ body: 'x', aliasId: ID, topicId: ID });
    expect(openTicketRequestSchema.safeParse({ body: 'x', aliasId: 'billing' }).success).toBe(false);
  });

  // ADR-0039: the creator may say what the ticket is about. Trimmed and in NFC as the domain keeps it, so 200 characters are 200 characters.
  it('accepts a subject, trimmed and in NFC, and none at all', () => {
    expect(openTicketRequestSchema.parse({ body: 'x', subject: '  Factura duplicada ' }).subject).toBe('Factura duplicada');
    expect(openTicketRequestSchema.parse({ body: 'x', subject: 'Cafe\u0301' }).subject).toBe('Caf\u00e9');
    expect(openTicketRequestSchema.parse({ body: 'x', subject: 'x'.repeat(200) }).subject).toHaveLength(200);
    expect(openTicketRequestSchema.parse({ body: 'x' })).toEqual({ body: 'x' });
  });

  it.each([
    ['an empty subject', ''],
    ['a blank subject', '   '],
    ['a subject over 200 characters', 'x'.repeat(201)],
    ['a subject that is not text', 42],
    ['a null subject (a creator that has none leaves it out)', null],
  ])('refuses %s', (_, subject) => {
    expect(openTicketRequestSchema.safeParse({ body: 'x', subject }).success).toBe(false);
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
    ['an unknown key', { title: 'Hola' }],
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

  // The domain keeps an id, a name and an address trimmed, so the wire measures them trimmed and hands the trimmed text on (a test of the API ties the limits to the domain's).
  it('measures the external id, the name and the address without their padding, and hands them on trimmed', () => {
    const parsed = openTicketRequestSchema.parse({ body: ' x ', externalId: ` ${'x'.repeat(200)} `, requester: { email: '  jane@acme.example.com\n', displayName: ` ${'n'.repeat(200)}\t` } });
    expect(parsed.body).toBe(' x '); // a body is kept exactly as it was written
    expect([parsed.externalId, parsed.requester?.email, parsed.requester?.displayName]).toEqual(['x'.repeat(200), 'jane@acme.example.com', 'n'.repeat(200)]);
  });

  it.each([
    ['an external id of blanks', { body: 'x', externalId: '   ' }],
    ['a requester name of blanks', { body: 'x', requester: { email: 'j@a.example.com', displayName: '  ' } }],
    ['an address of blanks', { body: 'x', requester: { email: '     ' } }],
  ])('refuses %s: nothing is left once it is trimmed', (_, body) => {
    expect(openTicketRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('the system context of a new ticket (ADR-0118 §8: what the widget reads on its own when it sends)', () => {
  const context = { sourcePage: { url: 'https://app.example.com/obras/12/planos', title: 'Planos' }, browser: 'Chrome 131', os: 'Windows', viewport: { width: 1280, height: 720 }, language: 'es-CL', widgetVersion: '0.11.0' };

  it('accepts the whole context, and every member on its own', () => {
    expect(openTicketRequestSchema.parse({ body: 'x', systemContext: context }).systemContext).toEqual(context);
    for (const [key, value] of Object.entries(context)) expect(openTicketRequestSchema.parse({ body: 'x', systemContext: { [key]: value } }).systemContext).toEqual({ [key]: value });
    expect(openTicketRequestSchema.parse({ body: 'x', systemContext: {} }).systemContext).toEqual({});
  });

  // The API cleans the address and drops what it may not keep (a query, another origin) without refusing the ticket, so the wire only bounds its length.
  it('accepts any text as the address of the page, up to 2000 characters, so that the API drops what it may not keep instead of refusing the ticket', () => {
    for (const url of ['https://app.example.com/a?token=secret#x', 'not an address', 'javascript:alert(1)', `https://app.example.com/${'a'.repeat(1975)}`]) {
      expect(openTicketRequestSchema.safeParse({ body: 'x', systemContext: { sourcePage: { url } } }).success).toBe(true);
    }
  });

  it.each([
    ['an address over 2000 characters', { sourcePage: { url: `https://app.example.com/${'a'.repeat(1977)}` } }],
    ['a page without an address', { sourcePage: { title: 'Planos' } }],
    ['a title over 200 characters', { sourcePage: { url: 'https://app.example.com/', title: 'x'.repeat(201) } }],
    ['a browser over 60 characters', { browser: 'x'.repeat(61) }],
    ['an operating system over 60 characters', { os: 'x'.repeat(61) }],
    ['a language over 35 characters', { language: 'x'.repeat(36) }],
    ['a widget version over 40 characters', { widgetVersion: 'x'.repeat(41) }],
    ['a viewport that is not whole pixels', { viewport: { width: 12.5, height: 720 } }],
    ['a viewport of zero', { viewport: { width: 0, height: 720 } }],
    ['a viewport over 100000 pixels', { viewport: { width: 1280, height: 100_001 } }],
    ['a viewport without its height', { viewport: { width: 1280 } }],
    ['an unknown member (the user agent is never sent whole)', { userAgent: 'Mozilla/5.0' }],
    ['an unknown member of the page (its query string is never a member)', { sourcePage: { url: 'https://app.example.com/', query: 'a=1' } }],
  ])('refuses %s', (_, systemContext) => {
    expect(openTicketRequestSchema.safeParse({ body: 'x', systemContext }).success).toBe(false);
  });
});

describe('customer files on a new ticket and on a reply (ADR-0111 §1)', () => {
  const FILE = '00000000-0000-7000-8000-0000000000f1';

  it('lets a new ticket carry pending uploads, and still asks for its text', () => {
    expect(openTicketRequestSchema.parse({ body: 'See the screenshot', attachmentIds: [FILE] })).toEqual({ body: 'See the screenshot', attachmentIds: [FILE] });
    expect(openTicketRequestSchema.safeParse({ body: '', attachmentIds: [FILE] }).success).toBe(false);
    expect(openTicketRequestSchema.safeParse({ body: 'x', attachmentIds: ['captura.png'] }).success).toBe(false);
    expect(openTicketRequestSchema.safeParse({ body: 'x', attachmentIds: Array.from({ length: 101 }, () => FILE) }).success).toBe(false);
  });

  it('lets a reply carry files only, never neither text nor files', () => {
    expect(ticketMessageRequestSchema.parse({ body: '', attachmentIds: [FILE] })).toEqual({ body: '', attachmentIds: [FILE] });
    expect(ticketMessageRequestSchema.safeParse({ body: ' ', attachmentIds: [] }).success).toBe(false);
    expect(ticketMessageRequestSchema.safeParse({ body: 'x', attachmentIds: ['captura.png'] }).success).toBe(false);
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

  // ADR-0035 section 2: a customer who writes on a CLOSED ticket is told which ticket received the message, so that the widget follows the conversation there.
  it('answers a customer message with its id and the ticket that received it (a follow-up when the one they wrote on was CLOSED), and strips anything else', () => {
    expect(customerMessageCreatedSchema.parse({ id: ID, ticketId: OTHER, body: 'echo', number: 'IBU-2' })).toEqual({ id: ID, ticketId: OTHER });
    expect(customerMessageCreatedSchema.safeParse({ id: ID }).success).toBe(false); // the ticket is always named, even when it is the one they wrote on
    expect(customerMessageCreatedSchema.safeParse({ id: ID, ticketId: 'IBU-2' }).success).toBe(false);
  });

  const customerView = { viewer: 'CONTACT', id: ID, number: 'IBU-1', createdAt: WHEN, subject: 'No puedo entrar', statusCategory: 'WAITING_CUSTOMER', messages: [{ id: OTHER, author: 'CUSTOMER', body: 'hola', createdAt: WHEN }] };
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
    subject: 'Factura duplicada',
    originalSubject: 'Factura duplicada',
    excerpt: 'My invoice is wrong',
    discard: null,
    satisfactionSurveySuppressed: false,
    tagIds: [OTHER],
    bulletinId: null,
    groupId: null,
    aliasLabel: null,
    systemContext: null,
    messages: [{ id: OTHER, visibility: 'INTERNAL', author: { type: 'AGENT', id: ID }, body: 'note', bodyFormat: 'MARKDOWN', createdAt: WHEN, reply: null, attachments: [] }],
  };

  it('tells the agents the format of each body, and refuses a message without it (ADR-0087 §1)', () => {
    const [message] = agentView.messages;
    expect(agentTicketViewSchema.shape.messages.element.safeParse({ ...message, bodyFormat: 'PLAIN' }).success).toBe(true);
    expect(agentTicketViewSchema.shape.messages.element.safeParse({ ...message, bodyFormat: 'HTML' }).success).toBe(false);
    const withoutFormat: Record<string, unknown> = { ...message };
    delete withoutFormat.bodyFormat;
    expect(agentTicketViewSchema.shape.messages.element.safeParse(withoutFormat).success).toBe(false);
  });

  it('tells the agents which MCP client wrote an internal note, optional, and keeps it out of the customer view (ADR-0156 §11)', () => {
    const [message] = agentView.messages;
    const element = agentTicketViewSchema.shape.messages.element;
    expect(element.parse({ ...message, viaMcpClient: 'claude' }).viaMcpClient).toBe('claude');
    expect(element.safeParse(message).success).toBe(true);
    expect(element.safeParse({ ...message, viaMcpClient: 'slackbot' }).success).toBe(false);
    expect(Object.keys(customerTicketViewSchema.shape.messages.element.shape)).not.toContain('viaMcpClient');
    expect(Object.keys(customerTicketViewSchema.shape.messages.element.shape)).not.toContain('reply');
  });

  it('tells the agents where the links of a body stand (ADR-0108 §4), and reads a view without them (clients built before)', () => {
    const [message] = agentView.messages;
    const link = { start: 7, length: 6, hiddenStart: 13, hiddenLength: 29, href: 'https://acme.example.com/r' };
    const element = agentTicketViewSchema.shape.messages.element;
    expect(element.parse({ ...message, links: [link] }).links).toEqual([link]);
    expect(element.safeParse(message).success).toBe(true);
    for (const wrong of [{ ...link, length: 0 }, { ...link, hiddenLength: 0 }, { ...link, start: -1 }, { ...link, start: 1.5 }, { ...link, href: 'javascript:alert(1)' }, { ...link, href: 'ayuda' }]) {
      expect(element.safeParse({ ...message, links: [wrong] }).success).toBe(false);
    }
  });

  it('gives the customer the format and the markdown of a reply next to its plain text, and nothing else of it (ADR-0087 §8)', () => {
    const view = customerTicketViewSchema.parse({ ...customerView, messages: customerView.messages.map((m) => ({ ...m, bodyFormat: 'MARKDOWN', markdown: '**Hola**', pii: { body: 'x' } })) });
    expect(view.messages[0]).toMatchObject({ body: customerView.messages[0]?.body, bodyFormat: 'MARKDOWN', markdown: '**Hola**' });
    expect(view.messages[0]).not.toHaveProperty('pii');
    expect(customerTicketViewSchema.parse(customerView).messages[0]).not.toHaveProperty('markdown'); // optional: a client built before keeps parsing
  });

  it('takes a markdown body of a note or a reply up to its own limit, measured on the markdown (ADR-0087 §1)', () => {
    for (const schema of [noteRequestSchema, replyRequestSchema]) {
      expect(schema.safeParse({ body: 'a'.repeat(MAX_MARKDOWN_MESSAGE_BODY) }).success).toBe(true);
      expect(schema.safeParse({ body: 'a'.repeat(MAX_MARKDOWN_MESSAGE_BODY + 1) }).success).toBe(false);
    }
  });

  it('answers the undo with the format of the text it gives back (ADR-0087 §4)', () => {
    expect(replyCancelledSchema.parse({ id: ID, body: '**x**', bodyFormat: 'MARKDOWN' })).toEqual({ id: ID, body: '**x**', bodyFormat: 'MARKDOWN' });
    expect(replyCancelledSchema.safeParse({ id: ID, body: 'x' }).success).toBe(false);
  });

  it('answers the undo with the files of the reply, pending again for its author (ADR-0087)', () => {
    const file = { id: ID, filename: 'captura.png', contentType: 'image/png', size: 10, scanStatus: 'CLEAN', expiredAt: null };
    expect(replyCancelledSchema.parse({ id: ID, body: 'x', bodyFormat: 'PLAIN', attachments: [file] }).attachments).toEqual([file]);
  });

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
      originalSubject: 'An agent field',
      excerpt: 'hola',
      tagIds: [ID], // ADR-0091 §6: tags are internal marks
      messages: [{ id: OTHER, author: 'CUSTOMER', body: 'hola', createdAt: WHEN, visibility: 'INTERNAL', authorId: ID }],
    };
    expect(ticketViewSchema.parse(leaky)).toEqual(customerView);
  });

  // ADR-0091 §6: the customer contract does not expose tags, not even as an optional field a later change could fill.
  it('declares no tags in what a customer reads: their ticket or their list of tickets', () => {
    expect(Object.keys(customerTicketViewSchema.shape)).not.toContain('tagIds');
    expect(Object.keys(customerTicketListItemSchema.shape)).not.toContain('tagIds');
    // ADR-0095 §4: a ticket opened by a move says the ticket it came from, by id, like a follow-up.
    expect(customerTicketListItemSchema.shape.origin.unwrap().shape.kind.options).toEqual(['FOLLOW_UP', 'SPLIT', 'MOVE']);
    for (const schema of [customerTicketViewSchema, customerTicketListItemSchema]) expect(Object.keys(schema.shape)).not.toContain('companyTagIds'); // ADR-0091 §4, §6
  });

  // ADR-0116 §8-§9: a ticket that entered through a group carries the label of the alias the customer chose; never the group, the alias or the product.
  it('carries the alias label of a ticket that entered through a group in the customer\'s list, and nothing else of the way in', () => {
    const row = { id: ID, number: 'MDA-1', createdAt: WHEN, origin: null, subject: 'No puedo entrar', statusCategory: 'OPEN' };
    expect(customerTicketListItemSchema.parse({ ...row, aliasLabel: 'Algo no funciona', groupId: OTHER, aliasId: OTHER, productId: OTHER })).toEqual({ ...row, aliasLabel: 'Algo no funciona' });
    expect(customerTicketListItemSchema.parse(row)).toEqual(row); // a ticket of any other way in: no key
  });

  // ADR-0115 §4: a triage ticket opened by a reply to a ticket of an inactive product links to it, for the agents only (the customer is never told).
  it('lets an agent read the origin of a reply to a ticket of an inactive product, in triage and after it, and never tells the customer', () => {
    expect(agentTicketViewSchema.shape.origin.unwrap().shape.kind.options).toEqual(['FOLLOW_UP', 'SPLIT', 'MOVE', 'INACTIVE_PRODUCT_REPLY']);
    expect(triageTicketViewSchema.shape.origin.unwrap().shape.kind.options).toContain('INACTIVE_PRODUCT_REPLY'); // the panel names it on the triage ticket
    // ADR-0137 §6: a message of the triage view carries its table marks too, optional like those of a ticket message.
    const triageMessage = triageTicketViewSchema.shape.messages.element;
    const written = { id: '00000000-0000-7000-8000-0000000000c9', visibility: 'PUBLIC', author: { type: 'CONTACT', id: '00000000-0000-7000-8000-0000000000c9' }, body: 'a   b\nc   d', bodyFormat: 'PLAIN', createdAt: '2026-12-03T12:00:00.000Z' };
    expect(triageMessage.parse({ ...written, tables: [{ start: 0, length: 11 }] }).tables).toEqual([{ start: 0, length: 11 }]);
    expect(triageMessage.safeParse(written).success).toBe(true);
    expect(triageMessage.safeParse({ ...written, tables: [{ start: -1, length: 11 }] }).success).toBe(false);
    expect(customerTicketListItemSchema.shape.origin.unwrap().shape.kind.options).not.toContain('INACTIVE_PRODUCT_REPLY');
  });

  // ADR-0091 §2: the agent reads the tags of the ticket, by id, at most the 50 a ticket keeps.
  it('answers an agent the tags of the ticket by id, and refuses a view without them or with a name', () => {
    expect(agentTicketViewSchema.parse({ ...agentView, tagIds: [] }).tagIds).toEqual([]);
    for (const tagIds of [undefined, ['Riesgo de churn'], Array.from({ length: 51 }, () => ID)]) {
      expect(agentTicketViewSchema.safeParse({ ...agentView, tagIds }).success).toBe(false);
    }
  });

  // ADR-0116 §8: the group the ticket entered through and the label of the alias, for agents; `null` for a ticket that did not enter through a group.
  it('answers an agent the group and the alias label the ticket entered with (or null), and refuses a view without them', () => {
    const entered = { ...agentView, groupId: OTHER, aliasLabel: 'Algo no funciona' };
    expect(agentTicketViewSchema.parse(entered)).toMatchObject({ groupId: OTHER, aliasLabel: 'Algo no funciona' });
    expect(agentTicketViewSchema.parse(agentView)).toMatchObject({ groupId: null, aliasLabel: null });
    for (const override of [{ groupId: undefined }, { aliasLabel: undefined }, { groupId: 'Portal' }]) {
      expect(agentTicketViewSchema.safeParse({ ...agentView, ...override }).success).toBe(false);
    }
    expect(customerTicketViewSchema.parse({ ...customerView, groupId: OTHER, aliasLabel: 'Algo no funciona' })).not.toHaveProperty('groupId'); // never the customer's
  });

  // ADR-0118 §8, §10: where the ticket was opened and the customer's technical data, for agents only (read-only «Contexto»); `null` for a ticket without it.
  it('answers an agent the system context of the ticket (or null, the field optional for older clients), and never tells the customer', () => {
    const systemContext = { sourcePage: { url: 'https://app.example.com/obras/12', title: null }, browser: 'Chrome 131', os: null, viewport: { width: 1280, height: 720 }, language: null, widgetVersion: '0.11.0' };
    expect(agentTicketViewSchema.parse({ ...agentView, systemContext }).systemContext).toEqual(systemContext);
    expect(agentTicketViewSchema.parse({ ...agentView, systemContext: { ...systemContext, sourcePage: null } }).systemContext?.sourcePage).toBeNull();
    expect(agentTicketViewSchema.parse(agentView).systemContext).toBeNull();
    expect(agentTicketViewSchema.safeParse({ ...agentView, systemContext: undefined }).success).toBe(true); // optional: a client built before keeps parsing
    expect(agentTicketViewSchema.safeParse({ ...agentView, systemContext: { ...systemContext, viewport: { width: 0, height: 720 } } }).success).toBe(false);
    expect(Object.keys(customerTicketViewSchema.shape)).not.toContain('systemContext');
    expect(Object.keys(customerTicketListItemSchema.shape)).not.toContain('systemContext');
    expect(customerTicketViewSchema.parse({ ...customerView, systemContext })).not.toHaveProperty('systemContext');
  });

  // ADR-0039: the subject the help desk writes is internal (golden rule 2), and the excerpt is a derivation for agents' lists.
  it('answers an agent the subject (or null) and the excerpt, and refuses a view without them', () => {
    expect(agentTicketViewSchema.parse({ ...agentView, subject: null }).subject).toBeNull();
    expect(agentTicketViewSchema.safeParse({ ...agentView, subject: undefined }).success).toBe(false);
    expect(agentTicketViewSchema.safeParse({ ...agentView, excerpt: undefined }).success).toBe(false);
    expect(agentTicketViewSchema.safeParse({ ...agentView, excerpt: 'x'.repeat(141) }).success).toBe(false);
  });

  // ADR-0043: the customer reads their own subject and the category of the status; the agent reads the original beside the working subject.
  it('answers the customer their subject and the category of the status, and refuses a view without them or with a category outside the six', () => {
    expect(customerTicketViewSchema.parse(customerView)).toMatchObject({ subject: 'No puedo entrar', statusCategory: 'WAITING_CUSTOMER' });
    for (const override of [{ subject: undefined }, { statusCategory: undefined }, { statusCategory: 'DISCARDED' }, { subject: 'x'.repeat(201) }]) {
      expect(customerTicketViewSchema.safeParse({ ...customerView, ...override }).success).toBe(false);
    }
  });

  it('answers an agent the original subject (or null), and refuses a view without it', () => {
    expect(agentTicketViewSchema.parse({ ...agentView, originalSubject: null }).originalSubject).toBeNull();
    expect(agentTicketViewSchema.safeParse({ ...agentView, originalSubject: undefined }).success).toBe(false);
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

  // ADR-0024: an agent that sees a discarded ticket reads why and when. The status is the one it had (a discarded ticket has no category of its own).
  describe('a discarded ticket in the agent view', () => {
    const discarded = { ...agentView, discard: { reason: 'NOT_SUPPORT', discardedAt: WHEN } };

    it('carries why and when, and nothing else of the discard', () => {
      expect(agentTicketViewSchema.parse(discarded)).toEqual(discarded);
      expect(agentTicketViewSchema.parse({ ...discarded, discard: { reason: 'MOVED', discardedAt: WHEN } }).discard).toEqual({ reason: 'MOVED', discardedAt: WHEN }); // ADR-0095 §3
      expect(agentTicketViewSchema.parse({ ...discarded, discard: { ...discarded.discard, previous: { statusId: ID }, by: ID } }).discard).toEqual(discarded.discard);
    });

    it.each([
      ['a reason outside the three', { reason: 'OTHER', discardedAt: WHEN }],
      ['a reason in lower case', { reason: 'spam', discardedAt: WHEN }],
      ['an instant that is not one', { reason: 'SPAM', discardedAt: 'yesterday' }],
      ['no instant', { reason: 'SPAM' }],
    ])('refuses %s', (_, discard) => {
      expect(agentTicketViewSchema.safeParse({ ...agentView, discard }).success).toBe(false);
    });

    it('is told by `discard` being present: a ticket that is not discarded says null, and a view without the field is refused', () => {
      expect(agentTicketViewSchema.safeParse(agentView).success).toBe(true);
      expect(agentTicketViewSchema.safeParse({ ...agentView, discard: undefined }).success).toBe(false);
    });
  });

  // ADR-0078 §5: an imported ticket says where it came from and the number it had there, so the panel shows «Zendesk #12345». Absent for every other ticket.
  describe('an imported ticket in the agent view', () => {
    const imported = { ...agentView, source: 'EMAIL', importedFrom: 'ZENDESK', externalNumber: '12345' };

    it('carries the help desk it came from and its number there, and nothing for a ticket opened here', () => {
      expect(agentTicketViewSchema.parse(imported)).toEqual(imported);
      expect(agentTicketViewSchema.parse(agentView)).not.toHaveProperty('importedFrom');
    });

    it.each([
      ['a help desk that is not one it imports from', { importedFrom: 'FRESHDESK' }],
      ['the stored key instead of the number', { externalNumber: 'zendesk:12345' }],
      ['an empty number', { externalNumber: '' }],
    ])('refuses %s', (_, override) => {
      expect(agentTicketViewSchema.safeParse({ ...imported, ...override }).success).toBe(false);
    });

    it('never reaches the customer view', () => {
      expect(ticketViewSchema.parse({ ...customerView, importedFrom: 'ZENDESK', externalNumber: '12345' })).toEqual(customerView);
    });
  });

  describe('discarding a ticket (POST /v1/tickets/:id/discard)', () => {
    it.each([['SPAM'], ['AUTOMATED'], ['NOT_SUPPORT']])('takes the reason %s and nothing else', (reason) => {
      expect(discardTicketRequestSchema.parse({ reason })).toEqual({ reason });
    });

    it.each([
      ['no reason: it is mandatory', {}],
      ['a reason outside the three', { reason: 'OTHER' }],
      ['MOVED: only moving a ticket to another product discards with it (ADR-0095 §3)', { reason: 'MOVED' }],
      ['a reason in lower case', { reason: 'spam' }],
      ['a free text next to the reason: the audit trail keeps the reason, and no one writes text there', { reason: 'SPAM', note: 'it was spam' }],
    ])('refuses %s', (_, body) => {
      expect(discardTicketRequestSchema.safeParse(body).success).toBe(false);
    });

    it('answers why and when, and nothing else', () => {
      expect(ticketDiscardSchema.parse({ reason: 'SPAM', discardedAt: WHEN, by: ID })).toEqual({ reason: 'SPAM', discardedAt: WHEN });
      expect(ticketDiscardSchema.safeParse({ reason: 'SPAM', discardedAt: 'yesterday' }).success).toBe(false);
    });
  });

  describe('moving a ticket (POST /v1/tickets/:id/transitions)', () => {
    it('takes the status the ticket goes to, as an id, and nothing else: the workflow decides whether it may', () => {
      expect(transitionTicketRequestSchema.parse({ statusId: ID })).toEqual({ statusId: ID });
    });

    // ADR-0110 §3: the explicit confirmation to resolve a ticket with open dependencies.
    it('takes the confirmation to resolve a ticket with open dependencies, as a boolean', () => {
      expect(transitionTicketRequestSchema.parse({ statusId: ID, confirmOpenDependencies: true })).toEqual({ statusId: ID, confirmOpenDependencies: true });
      expect(transitionTicketRequestSchema.safeParse({ statusId: ID, confirmOpenDependencies: 'yes' }).success).toBe(false);
    });

    it('refuses to resolve with open dependencies by a problem that lists them by id, number and product, and nothing else', () => {
      const problem = { type: 'https://errors.tasuke.test/ticket-has-open-dependencies', title: 'Ticket has open dependencies', status: 409, detail: 'x', instance: '/v1/tickets/x/transitions', code: 'TICKET_HAS_OPEN_DEPENDENCIES' };
      const open = { ticketId: ID, number: 'TI-12', productId: OTHER };
      expect(ticketHasOpenDependenciesProblemSchema.parse({ ...problem, openDependencies: [{ ...open, subject: 'secret' }] }).openDependencies).toEqual([open]);
      expect(ticketHasOpenDependenciesProblemSchema.safeParse({ ...problem, openDependencies: [] }).success).toBe(false);
      expect(ticketHasOpenDependenciesProblemSchema.safeParse({ ...problem, code: 'TRANSITION_VALIDATION_FAILED', openDependencies: [open] }).success).toBe(false);
    });

    it.each([
      ['no status', {}],
      ['a status that is not an id: statuses are asked for by id, never by name', { statusId: 'En progreso' }],
      ['a category instead of a status', { statusId: 'OPEN' }],
      ['a status that is null', { statusId: null }],
      ['a workflow version or a team next to the status', { statusId: ID, workflowVersion: 2, teamId: OTHER }],
    ])('refuses %s', (_, body) => {
      expect(transitionTicketRequestSchema.safeParse(body).success).toBe(false);
    });

    it('answers where the ticket is now: the status and its category, nothing else', () => {
      expect(ticketTransitionSchema.parse({ statusId: ID, statusCategory: 'SOLVED', name: 'Resuelto' })).toEqual({ statusId: ID, statusCategory: 'SOLVED' });
      expect(ticketTransitionSchema.safeParse({ statusId: ID, statusCategory: 'DISCARDED' }).success).toBe(false);
    });
  });

  describe('changing the subject of a ticket (PUT /v1/tickets/:id/subject, ADR-0039)', () => {
    it('takes the new subject trimmed and in NFC, or null to clear it', () => {
      expect(changeTicketSubjectRequestSchema.parse({ subject: '  Cobro doble ' })).toEqual({ subject: 'Cobro doble' });
      expect(changeTicketSubjectRequestSchema.parse({ subject: 'Cafe\u0301' })).toEqual({ subject: 'Caf\u00e9' });
      expect(changeTicketSubjectRequestSchema.parse({ subject: null })).toEqual({ subject: null });
    });

    it.each([
      ['no subject at all: clearing is an explicit null', {}],
      ['an empty subject', { subject: '' }],
      ['a blank subject', { subject: '  ' }],
      ['a subject over 200 characters', { subject: 'x'.repeat(201) }],
      ['a subject that is not text', { subject: 5 }],
      ['anything next to it', { subject: 'x', statusId: OTHER }],
    ])('refuses %s', (_, body) => {
      expect(changeTicketSubjectRequestSchema.safeParse(body).success).toBe(false);
    });
  });

  describe('changing the priority of a ticket (PUT /v1/tickets/:id/priority, A7)', () => {
    it.each(['LOW', 'NORMAL', 'HIGH', 'URGENT'])('takes %s', (priority) => {
      expect(changeTicketPriorityRequestSchema.parse({ priority })).toEqual({ priority });
    });

    it.each([
      ['no priority', {}],
      ['a priority that is not in the fixed set (ADR-0020)', { priority: 'CRITICAL' }],
      ['a priority in another case', { priority: 'high' }],
      ['null: a ticket always has a priority', { priority: null }],
      ['a number', { priority: 1 }],
      ['anything next to it', { priority: 'HIGH', priorityRank: 0 }],
    ])('refuses %s', (_, body) => {
      expect(changeTicketPriorityRequestSchema.safeParse(body).success).toBe(false);
    });
  });

  describe('changing the topic of a ticket (PUT /v1/tickets/:id/topic, ADR-0042)', () => {
    it('takes a topic by id', () => {
      expect(changeTicketTopicRequestSchema.parse({ topicId: ID })).toEqual({ topicId: ID });
    });

    // Product decision (2026-10-09): a ticket may open without a topic, but a change never takes it out.
    it.each([
      ['null: a change never takes the topic out', { topicId: null }],
      ['no topic', {}],
      ['a topic that is a name', { topicId: 'Problema de Login' }],
      ['a path of names', { topicId: 'Aplicación Mobile › Problema de Login' }],
      ['anything next to it', { topicId: ID, productId: ID }],
    ])('refuses %s', (_, body) => {
      expect(changeTicketTopicRequestSchema.safeParse(body).success).toBe(false);
    });
  });

  describe('linking a ticket to a bulletin (PUT /v1/tickets/:id/bulletin, ADR-0173 §5)', () => {
    it('takes a bulletin by id, or none to take the link away, and says which', () => {
      expect([ID, null].map((bulletinId) => changeTicketBulletinRequestSchema.parse({ bulletinId }))).toEqual([{ bulletinId: ID }, { bulletinId: null }]);
      for (const body of [{}, { bulletinId: 'none' }, { bulletinId: ID, reply: 'x' }]) expect(changeTicketBulletinRequestSchema.safeParse(body).success).toBe(false);
    });

    it('takes the bulletin a customer writes about when they open the ticket', () => {
      expect(openTicketRequestSchema.parse({ body: 'x', bulletinId: ID })).toEqual({ body: 'x', bulletinId: ID });
    });
  });

  describe('changing the tags of a ticket (POST /v1/tickets/:id/tags, ADR-0091 §2)', () => {
    it('takes the tags to add and the tags to remove by id, either list possibly empty', () => {
      expect(changeTicketTagsRequestSchema.parse({ add: [ID], remove: [OTHER] })).toEqual({ add: [ID], remove: [OTHER] });
      expect(changeTicketTagsRequestSchema.parse({ add: [], remove: [] })).toEqual({ add: [], remove: [] });
    });

    it.each([
      ['no list of tags to remove', { add: [ID] }],
      ['no list of tags to add', { remove: [ID] }],
      ['a tag that is a name', { add: ['Riesgo de churn'], remove: [] }],
      ['more than 50 tags at once', { add: Array.from({ length: 51 }, () => ID), remove: [] }],
      ['the whole set instead of a change', { tagIds: [ID] }],
      ['anything next to it', { add: [ID], remove: [], productId: ID }],
    ])('refuses %s', (_, body) => {
      expect(changeTicketTagsRequestSchema.safeParse(body).success).toBe(false);
    });

    it('answers the tags the ticket has after the change, by id', () => {
      expect(ticketTagsSchema.parse({ tagIds: [ID, OTHER] })).toEqual({ tagIds: [ID, OTHER] });
      expect(ticketTagsSchema.safeParse({ tagIds: ['Riesgo de churn'] }).success).toBe(false);
    });
  });

  describe('linking the customer of a ticket to a company (PUT /v1/tickets/:id/customer-company, ADR-0041)', () => {
    it('takes a company, with or without the other open tickets of the customer', () => {
      expect(linkTicketCustomerCompanyRequestSchema.parse({ companyId: ID })).toEqual({ companyId: ID });
      expect(linkTicketCustomerCompanyRequestSchema.parse({ companyId: ID, includeOtherOpenTickets: true })).toEqual({ companyId: ID, includeOtherOpenTickets: true });
    });

    it('takes null to unlink', () => {
      expect(linkTicketCustomerCompanyRequestSchema.parse({ companyId: null })).toEqual({ companyId: null });
    });

    it.each([
      ['no company', {}],
      ['a company that is not an id', { companyId: 'Acme' }],
      ['an include flag that is not a boolean', { companyId: ID, includeOtherOpenTickets: 'yes' }],
      ['anything next to it', { companyId: ID, contactId: OTHER }],
    ])('refuses %s', (_, body) => {
      expect(linkTicketCustomerCompanyRequestSchema.safeParse(body).success).toBe(false);
    });
  });

  describe('the participants of a ticket (GET /v1/tickets/:id/participants, ADR-0127)', () => {
    it('carries the count and, for the help desk, each address with the contact it belongs to', () => {
      const body = { count: 2, participants: [{ address: 'bob@acme.example.com', contactId: ID, displayName: 'Bob' }, { address: 'carol@supplier.example.org' }] };
      expect(ticketParticipantsSchema.parse(body)).toEqual(body);
    });

    it('keeps a count-only answer without a participants key, and strips anything undeclared', () => {
      const parsed = ticketParticipantsSchema.parse({ count: 3, addresses: ['bob@acme.example.com'] });
      expect(parsed).toEqual({ count: 3 });
      expect('participants' in parsed).toBe(false);
      expect(ticketParticipantsSchema.parse({ count: 1, participants: [{ address: 'bob@acme.example.com', phone: '+1 555' }] })).toEqual({ count: 1, participants: [{ address: 'bob@acme.example.com' }] });
    });

    it.each([
      ['a negative count', { count: -1 }],
      ['a count that is not whole', { count: 1.5 }],
      ['a participant without an address', { count: 1, participants: [{ displayName: 'Bob' }] }],
      ['a contact that is not an id', { count: 1, participants: [{ address: 'bob@acme.example.com', contactId: 'bob' }] }],
      ['more than 50 participants', { count: 51, participants: Array.from({ length: 51 }, (_, n) => ({ address: `p${n}@acme.example.com` })) }],
    ])('refuses %s', (_, body) => {
      expect(ticketParticipantsSchema.safeParse(body).success).toBe(false);
    });
  });

  // ADR-0141 §8: the participants an agent adds and removes travel in the BODY (never the path), as e-mail addresses.
  describe('changing who is in copy (PATCH /v1/tickets/:id/participants, ADR-0141 §8)', () => {
    const schema = changeTicketParticipantsRequestSchema;

    it('takes addresses to add, to remove, or both, and either list may be left out', () => {
      expect(schema.parse({ add: ['vendor@supplier.example.com'] })).toEqual({ add: ['vendor@supplier.example.com'] });
      expect(schema.parse({ remove: ['boss@acme.example.com'] })).toEqual({ remove: ['boss@acme.example.com'] });
      expect(schema.parse({ add: ['a@x.example.com'], remove: ['b@x.example.com'] })).toEqual({ add: ['a@x.example.com'], remove: ['b@x.example.com'] });
      expect(schema.parse({})).toEqual({});
    });

    it('trims the addresses it takes', () => {
      expect(schema.parse({ add: ['  Vendor@Supplier.example.com '] })).toEqual({ add: ['Vendor@Supplier.example.com'] });
    });

    it.each([
      ['an address that is not one', { add: ['not an address'] }],
      ['an address to remove that is not one', { remove: ['boss'] }],
      ['an empty address', { add: [''] }],
      ['more than 50 addresses to add', { add: Array.from({ length: 51 }, (_, n) => `p${n}@acme.example.com`) }],
      ['more than 50 addresses to remove', { remove: Array.from({ length: 51 }, (_, n) => `p${n}@acme.example.com`) }],
      ['a list that is not a list', { add: 'a@x.example.com' }],
      ['a field it does not know', { add: [], contact: 'jane@acme.example.com' }],
    ])('refuses %s', (_, body) => {
      expect(schema.safeParse(body).success).toBe(false);
    });
  });

  describe('which participants await their first reply (ADR-0141 §5)', () => {
    it('marks a participant that awaits one, and says nothing of one that does not', () => {
      const parsed = ticketParticipantsSchema.parse({ count: 2, participants: [{ address: 'a@x.example.com', awaitingFirstReply: true }, { address: 'b@x.example.com' }] });
      expect(parsed.participants?.[0]).toEqual({ address: 'a@x.example.com', awaitingFirstReply: true });
      expect(parsed.participants?.[1]).toEqual({ address: 'b@x.example.com' });
    });

    it('refuses a mark that is not `true`: it is there or it is absent', () => {
      expect(ticketParticipantsSchema.safeParse({ count: 1, participants: [{ address: 'a@x.example.com', awaitingFirstReply: false }] }).success).toBe(false);
    });
  });

  describe('the copy changes of a reply (POST /v1/tickets/:id/replies, ADR-0141 §8)', () => {
    it('takes `cc` with what to add and remove, and the conversation mark, next to the text', () => {
      const body = { body: 'Hola', cc: { add: ['vendor@supplier.example.com'], remove: ['boss@acme.example.com'] }, includeConversation: true };
      expect(replyRequestSchema.parse(body)).toEqual(body);
      expect(replyRequestSchema.parse({ body: 'Hola', cc: { add: ['vendor@supplier.example.com'] } })).toEqual({ body: 'Hola', cc: { add: ['vendor@supplier.example.com'] } });
    });

    it('is a reply as before without them', () => {
      expect(replyRequestSchema.parse({ body: 'Hola' })).toEqual({ body: 'Hola' });
    });

    it.each([
      ['an address that is not one', { body: 'Hola', cc: { add: ['nobody'] } }],
      ['a `cc` that is a list', { body: 'Hola', cc: ['a@x.example.com'] }],
      ['a `cc` with a field it does not know', { body: 'Hola', cc: { add: [], bcc: ['a@x.example.com'] } }],
      ['a mark that is not a boolean', { body: 'Hola', includeConversation: 'yes' }],
      ['a request for the missing fields that is not a boolean', { body: 'Hola', requestMissingFields: 'yes' }],
      ['more than 50 addresses to add', { body: 'Hola', cc: { add: Array.from({ length: 51 }, (_, n) => `p${n}@acme.example.com`) } }],
    ])('refuses %s', (_, body) => {
      expect(replyRequestSchema.safeParse(body).success).toBe(false);
    });

    it('takes the request for the missing fields, and gives it back with the undo (ADR-0145 §8)', () => {
      expect(replyRequestSchema.parse({ body: 'Hola', requestMissingFields: true })).toEqual({ body: 'Hola', requestMissingFields: true });
      const cancelled = { id: ID, body: 'x', bodyFormat: 'PLAIN', requestMissingFields: true };
      expect(replyCancelledSchema.parse(cancelled)).toEqual(cancelled);
    });

    it('gives the undo back the changes and the mark, so that the composer can restore them', () => {
      const cancelled = { id: ID, body: 'x', bodyFormat: 'PLAIN', cc: { add: ['a@x.example.com'], remove: [] }, includeConversation: true };
      expect(replyCancelledSchema.parse(cancelled)).toEqual(cancelled);
      expect(replyCancelledSchema.parse({ id: ID, body: 'x', bodyFormat: 'PLAIN' })).toEqual({ id: ID, body: 'x', bodyFormat: 'PLAIN' }); // optional: a client built before keeps parsing
    });
  });

  describe('the count of the other open tickets of the customer (GET /v1/tickets/:id/customer-open-tickets)', () => {
    it('is a count and nothing else: an allowlist, so the ids and the names of those tickets never leave', () => {
      expect(customerOpenTicketsSchema.parse({ count: 3, tickets: [ID] })).toEqual({ count: 3 });
      expect(customerOpenTicketsSchema.safeParse({ count: -1 }).success).toBe(false);
      expect(customerOpenTicketsSchema.safeParse({ count: 1.5 }).success).toBe(false);
    });
  });

  describe('assigning a ticket (PUT /v1/tickets/:id/assignee)', () => {
    it('takes the agent the ticket goes to, as an id, and nothing else: the agent who takes it names themselves', () => {
      expect(assignTicketRequestSchema.parse({ agentId: ID })).toEqual({ agentId: ID });
    });

    it('takes null to leave the ticket without an assignee (ADR-0063 §3)', () => {
      expect(assignTicketRequestSchema.parse({ agentId: null })).toEqual({ agentId: null });
    });

    it.each([
      ['no agent', {}],
      ['an agent that is not an id', { agentId: 'ada' }],
      ['a team: the ticket belongs to its owner team for good', { agentId: ID, teamId: OTHER }],
      ['a status or a product', { agentId: ID, statusId: OTHER }],
    ])('refuses %s', (_, body) => {
      expect(assignTicketRequestSchema.safeParse(body).success).toBe(false);
    });

    it('answers who the ticket is assigned to, and nothing else', () => {
      expect(ticketAssignmentSchema.parse({ assigneeId: ID, email: 'ada@example.test' })).toEqual({ assigneeId: ID });
      expect(ticketAssignmentSchema.parse({ assigneeId: null })).toEqual({ assigneeId: null }); // unassigned (ADR-0063 §3)
      expect(ticketAssignmentSchema.safeParse({}).success).toBe(false);
    });
  });

  // ADR-0064 §5: GET /v1/tickets/status-counts, the totals of the columns of the board: the list's filters with a product, capped counts, and no data of a ticket.
  describe('the counts by status (GET /v1/tickets/status-counts)', () => {
    const STATUSES = Array.from({ length: 50 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`);

    it('takes the product and the filters of the list, and a list of statuses as comma-separated ids', () => {
      expect(ticketStatusCountsQuerySchema.parse({ productId: ID })).toEqual({ productId: ID });
      const query = { productId: ID, ownerTeamId: OTHER, statusCategory: 'OPEN', assignee: 'me', priority: 'URGENT', topicId: OTHER, topicScope: 'subtree', companyId: OTHER, contactId: ID, discarded: 'false', breached: 'true', number: 'IBU-7', statusIds: `${ID},${OTHER}`, tagId: ID, companyTagId: OTHER };
      // The filters that take several values read one as a list of one, as in the list.
      expect(ticketStatusCountsQuerySchema.parse(query)).toEqual({ ...query, ownerTeamId: [OTHER], statusCategory: ['OPEN'], assignee: ['me'], priority: ['URGENT'], topicId: [OTHER], tagId: [ID], companyTagId: [OTHER] });
      expect(ticketStatusCountsQuerySchema.parse({ productId: ID, statusIds: STATUSES.join(',') }).statusIds).toBe(STATUSES.join(','));
    });

    it.each([
      ['no product: a board is of one product', {}],
      ['a product that is not an id', { productId: 'ibu' }],
      ['a cursor: counts have no pages', { productId: ID, cursor: 'abc' }],
      ['a sort: counts have no order', { productId: ID, sort: 'newest' }],
      ['a limit', { productId: ID, limit: '10' }],
      ['one status: the list of statuses is the filter', { productId: ID, statusId: OTHER }],
      ['an empty list of statuses', { productId: ID, statusIds: '' }],
      ['a status that is not an id', { productId: ID, statusIds: `${ID},nuevo` }],
      ['a list with an empty entry', { productId: ID, statusIds: `${ID},` }],
      ['a list with spaces', { productId: ID, statusIds: `${ID}, ${OTHER}` }],
      ['more than 50 statuses', { productId: ID, statusIds: [...STATUSES, ID].join(',') }],
      ['a parameter nobody declared', { productId: ID, statusName: 'Nuevo' }],
    ])('refuses %s', (_, query) => {
      expect(ticketStatusCountsQuerySchema.safeParse(query).success).toBe(false);
    });

    it('answers a capped count per status and nothing else of a ticket', () => {
      const counts = { counts: [{ statusId: ID, count: 3, capped: false }, { statusId: OTHER, count: 1000, capped: true }] };
      expect(ticketStatusCountsSchema.parse(counts)).toEqual(counts);
      expect(ticketStatusCountsSchema.parse({ counts: [{ statusId: ID, count: 0, capped: false, number: 'IBU-1', subject: 'x' }], total: 9 })).toEqual({ counts: [{ statusId: ID, count: 0, capped: false }] });
      for (const bad of [{ statusId: ID, count: -1, capped: false }, { statusId: ID, count: 1.5, capped: false }, { statusId: ID, count: 1 }, { statusId: 'nuevo', count: 1, capped: false }]) {
        expect(ticketStatusCountsSchema.safeParse({ counts: [bad] }).success).toBe(false);
      }
    });
  });

  // GET /v1/tickets (docs/04 "Consultas"): query strings are text, the page is bounded, and what a row says is an allowlist.
  describe('the list of tickets (GET /v1/tickets)', () => {
    describe('listTicketsQuerySchema', () => {
      it('takes no filter at all: the first page of everything the agent sees', () => {
        expect(listTicketsQuerySchema.parse({})).toEqual({});
      });

      it('takes the filters as the text of a query string, and a limit as a number', () => {
        expect(listTicketsQuerySchema.parse({ productId: ID, ownerTeamId: OTHER, statusCategory: 'OPEN', assignee: ID, limit: '50', cursor: 'abc_-1' })).toEqual({
          productId: ID,
          ownerTeamId: [OTHER],
          statusCategory: ['OPEN'],
          assignee: [ID],
          limit: 50,
          cursor: 'abc_-1',
        });
      });

      // A5: the inbox at scale. Query strings are text, so a flag is the word `true` or `false`; the sort and the filters only ever take tickets away or reorder them.

      it('orders by a column, in a direction, and by a custom field (ADR-0161 §9)', () => {
        for (const sort of ['subject', 'status', 'assignee', 'lastMessage', 'priority', 'due']) expect(listTicketsQuerySchema.parse({ sort, direction: 'desc' })).toEqual({ sort, direction: 'desc' });
        expect(listTicketsQuerySchema.parse({ productId: ID, sort: 'customField', sortCustomFieldId: OTHER, direction: 'asc' })).toEqual({ productId: ID, sort: 'customField', sortCustomFieldId: OTHER, direction: 'asc' });
        expect(listTicketsQuerySchema.safeParse({ sort: 'subject', direction: 'down' }).success).toBe(false);
        expect(listTicketsQuerySchema.safeParse({ sort: 'customField', sortCustomFieldId: 'x' }).success).toBe(false);
        for (const order of [{ direction: 'asc' }, { sortCustomFieldId: ID }]) expect(ticketStatusCountsQuerySchema.safeParse({ productId: ID, ...order }).success).toBe(false); // a count has no order
      });

      it('takes a sort, an exact number, a priority, a topic and the flag for discarded tickets', () => {
        expect(listTicketsQuerySchema.parse({ sort: 'priority', number: 'IBU-1042', priority: 'URGENT', topicId: ID, discarded: 'true' })).toEqual({
          sort: 'priority',
          number: 'IBU-1042',
          priority: ['URGENT'],
          topicId: [ID],
          discarded: 'true',
        });
      });

      // ADR-0118 §10, Q9: clauses `<fieldId>:<op>:<value>` on the custom fields of the product, and the fields whose values the rows carry for the columns.
      it('takes custom field clauses and columns, one or several, the value keeping any colon', () => {
        expect(listTicketsQuerySchema.parse({ productId: ID, customField: `${ID}:is:a:b`, customFieldColumn: OTHER })).toEqual({ productId: ID, customField: [`${ID}:is:a:b`], customFieldColumn: [OTHER] });
        expect(listTicketsQuerySchema.parse({ customField: [`${ID}:gte:1`, `${ID}:lte:9`, `${OTHER}:includes:x`] }).customField).toEqual([`${ID}:gte:1`, `${ID}:lte:9`, `${OTHER}:includes:x`]);
      });

      it.each([
        ['an unknown operator', { customField: `${ID}:contains:x` }],
        ['a clause without a value', { customField: `${ID}:is:` }],
        ['a field that is not an id', { customField: 'platform:is:ios' }],
        ['a value over 100 characters', { customField: `${ID}:is:${'x'.repeat(101)}` }],
        ['a column that is not an id', { customFieldColumn: 'platform' }],
      ])('refuses %s', (_, query) => {
        expect(listTicketsQuerySchema.safeParse(query).success).toBe(false);
      });

      it('lets a row carry the values of the columns asked for, and stays valid without them', () => {
        const value = { fieldId: ID, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'ios', label: 'iOS' };
        expect(ticketListItemSchema.shape.customFields.parse([value])).toEqual([value]);
        expect(ticketListItemSchema.shape.customFields.parse(undefined)).toBeUndefined();
        expect(ticketStatusCountsQuerySchema.safeParse({ productId: ID, customField: `${ID}:is:ios` }).success).toBe(true);
        expect(ticketStatusCountsQuerySchema.safeParse({ productId: ID, customFieldColumn: ID }).success).toBe(false); // counts carry no rows
      });

      // ADR-0042: a topic with its subtopics; without the scope the filter keeps its meaning (only that topic).
      it.each([['topic'], ['subtree']])('takes the topic scope %s next to a topic', (topicScope) => {
        expect(listTicketsQuerySchema.parse({ topicId: ID, topicScope })).toEqual({ topicId: [ID], topicScope });
      });

      // ADR-0032 (updated): the history of a customer and of a company are the same list with one more filter each.
      // ADR-0058 §4: «Vencidos». Optional, so a client that does not know it keeps compiling and asking as before.
      // ADR-0159 §6: at risk without the breached ones, a flag of its own beside `slaAtRisk`.
      it.each([['true'], ['false']])('takes the at-risk-only flag %s', (slaAtRiskOnly) => {
        expect(listTicketsQuerySchema.parse({ slaAtRiskOnly }).slaAtRiskOnly).toBe(slaAtRiskOnly);
        expect(ticketStatusCountsQuerySchema.parse({ productId: ID, slaAtRiskOnly }).slaAtRiskOnly).toBe(slaAtRiskOnly);
      });

      it.each([['true'], ['false']])('takes the breached flag %s', (breached) => {
        expect(listTicketsQuerySchema.parse({ breached }).breached).toBe(breached);
      });

      // ADR-0064 §5: a column of the board is the list of one status, next to the other filters.
      it('takes a status, next to its category and product', () => {
        expect(listTicketsQuerySchema.parse({ productId: ID, statusCategory: 'OPEN', statusId: OTHER })).toEqual({ productId: ID, statusCategory: ['OPEN'], statusId: OTHER });
      });

      it('takes the company and the customer of the history', () => {
        expect(listTicketsQuerySchema.parse({ companyId: ID, contactId: OTHER })).toEqual({ companyId: ID, contactId: OTHER });
      });

      // Where the tickets came from (`Ticket.source`): one source or several, like the other multi-value filters.
      it('takes one source or several, without repeats', () => {
        expect(listTicketsQuerySchema.parse({ source: 'EMAIL' }).source).toEqual(['EMAIL']);
        expect(listTicketsQuerySchema.parse({ source: ['WEB', 'API', 'WEB'] }).source).toEqual(['WEB', 'API']);
      });

      it.each([['newest'], ['oldest'], ['priority'], ['triage']])('takes the sort %s', (sort) => {
        expect(listTicketsQuerySchema.parse({ sort }).sort).toBe(sort);
      });

      it.each([
        ['a sort that does not exist', { sort: 'sla' }],
        ['a sort in upper case', { sort: 'NEWEST' }],
        ['a number that is not a ticket number', { number: '1042' }],
        ['a number in lower case', { number: 'ibu-1042' }],
        ['a number with a sequence of zero digits', { number: 'IBU-' }],
        ['a number with a prefix that is too long', { number: 'ABCDEF-1' }],
        ['a priority outside the four', { priority: 'CRITICAL' }],
        ['a priority in lower case', { priority: 'urgent' }],
        ['a topic that is not an id', { topicId: 'billing' }],
        ['a topic scope that does not exist', { topicId: ID, topicScope: 'children' }],
        ['a topic scope in upper case', { topicId: ID, topicScope: 'SUBTREE' }],
        ['a company that is not an id', { companyId: 'acme' }],
        ['a customer that is not an id', { contactId: 'jane@acme.example.com' }],
        ['a discarded flag that is not true or false', { discarded: 'yes' }],
        ['a discarded flag as a number', { discarded: 1 }],
        ['a Zendesk number that is not a number', { zendeskNumber: 'IBU-1042' }],
        ['a Zendesk number with its key prefix', { zendeskNumber: 'zendesk:12345' }],
        ['a Zendesk number with zeros in front', { zendeskNumber: '012345' }],
        ['a breached flag that is not true or false', { breached: 'yes' }],
        ['an at-risk-only flag that is not true or false', { slaAtRiskOnly: 'yes' }],
        ['a source that is not an intake source', { source: 'SLACK' }],
        ['a source in lower case', { source: 'email' }],
      ])('refuses %s', (_, query) => {
        expect(listTicketsQuerySchema.safeParse(query).success).toBe(false);
      });

      it.each([['me'], ['unassigned'], [ID]])('takes the assignee %s: an agent, the agent who asks, or nobody', (assignee) => {
        expect(listTicketsQuerySchema.parse({ assignee }).assignee).toEqual([assignee]);
      });

      // Several values of one filter (OR within it, AND across filters) come as the parameter repeated, `?priority=HIGH&priority=URGENT`, which a query string
      // parser reads as a list. One value keeps working as before (ADR-0016: additive to /v1); either way the schema answers a list, without repeats.
      it('takes several values of each multi-value filter, as the parameter repeated, without repeats', () => {
        expect(
          listTicketsQuerySchema.parse({
            ownerTeamId: [ID, OTHER, ID],
            statusCategory: ['NEW', 'OPEN'],
            assignee: ['unassigned', 'me', ID, 'me'],
            priority: ['HIGH', 'URGENT', 'HIGH'],
            topicId: [ID, OTHER],
          }),
        ).toEqual({ ownerTeamId: [ID, OTHER], statusCategory: ['NEW', 'OPEN'], assignee: ['unassigned', 'me', ID], priority: ['HIGH', 'URGENT'], topicId: [ID, OTHER] });
      });

      it('takes up to 20 distinct values of one filter, and counts a repeated one once', () => {
        const ids = Array.from({ length: 20 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`);
        expect(listTicketsQuerySchema.parse({ topicId: ids }).topicId).toHaveLength(20);
        expect(listTicketsQuerySchema.parse({ topicId: [...ids, ...ids] }).topicId).toHaveLength(20);
      });

      // UUID text is case insensitive, and the API counts an id once whatever its spelling: the boundary must count it the same way, or it refuses a list the use case takes.
      it('counts an id spelled in another case as the same value, keeping the first spelling', () => {
        const ids = Array.from({ length: 20 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(10, '0')}ab`);
        const query = { topicId: [...ids, ...ids.map((id) => id.toUpperCase())], ownerTeamId: ids, assignee: ['me', ...ids.slice(0, 19), ...ids.slice(0, 19).map((id) => id.toUpperCase())] };
        expect(listTicketsQuerySchema.parse(query)).toEqual({ topicId: ids, ownerTeamId: ids, assignee: ['me', ...ids.slice(0, 19)] });
        expect(listTicketsQuerySchema.parse({ topicId: [ids[0]?.toUpperCase(), ids[0]] }).topicId).toEqual([ids[0]?.toUpperCase()]);
      });

      it.each([
        ['more than 20 distinct values of one filter', { topicId: Array.from({ length: 21 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`) }],
        ['one value that is not valid among several', { priority: ['HIGH', 'CRITICAL'] }],
        ['an assignee that is neither, among several', { assignee: ['me', 'ada'] }],
        ['a team that is not an id, among several', { ownerTeamId: [ID, 'help-desk'] }],
        ['a status category outside the six, among several', { statusCategory: ['OPEN', 'DISCARDED'] }],
        ['values separated by commas: the convention is the parameter repeated', { priority: 'HIGH,URGENT' }],
        ['an empty list', { priority: [] }],
        ['several products: the product stays one value', { productId: [ID, OTHER] }],
      ])('refuses %s', (_, query) => {
        expect(listTicketsQuerySchema.safeParse(query).success).toBe(false);
      });

      it.each([
        ['an assignee that is neither', { assignee: 'ada' }],
        ['an assignee in capitals', { assignee: 'ME' }],
        ['a product that is not an id', { productId: 'ibu' }],
        ['a team that is not an id', { ownerTeamId: 'help-desk' }],
        ['a status category outside the six', { statusCategory: 'DISCARDED' }],
        ['a status category in lower case', { statusCategory: 'open' }],
        ['a limit of zero', { limit: '0' }],
        ['a limit over a hundred', { limit: '101' }],
        ['a limit that is not a whole number', { limit: '2.5' }],
        ['a limit that is not a number', { limit: 'many' }],
        ['an empty limit', { limit: '' }],
        ['an empty cursor', { cursor: '' }],
        ['a cursor of more than 200 characters', { cursor: 'a'.repeat(201) }],
        ['a parameter nobody declared', { statusName: 'Nuevo' }],
        ['a status that is not an id', { statusId: 'nuevo' }],
        ['a sort order: the order of the list is fixed', { sort: 'asc' }],
      ])('refuses %s', (_, query) => {
        expect(listTicketsQuerySchema.safeParse(query).success).toBe(false);
      });

      // ADR-0078 §5: an imported ticket is found by the number it had in Zendesk, a parameter of its own so it never meets a Tasuke number.
      it('takes the number of a ticket in Zendesk', () => {
        expect(listTicketsQuerySchema.parse({ zendeskNumber: '12345' }).zendeskNumber).toBe('12345');
      });

      // ADR-0091 §4: the tags of the ticket and of its company, each one value or several, like the other filters.
      it('takes the tags of the ticket and the tags of its company, one or several each', () => {
        expect(listTicketsQuerySchema.parse({ tagId: ID, companyTagId: [ID, OTHER] })).toEqual({ tagId: [ID], companyTagId: [ID, OTHER] });
        for (const query of [{ tagId: 'churn' }, { companyTagId: [ID, 'churn'] }, { tagId: [] }]) expect(listTicketsQuerySchema.safeParse(query).success).toBe(false);
      });

      // ADR-0173 §5: the tickets of a bulletin, and the ones that may be linked to it, which have none.
      it('takes one bulletin, or none', () => {
        expect([ID, 'none'].map((bulletinId) => listTicketsQuerySchema.parse({ bulletinId }).bulletinId)).toEqual([ID, 'none']);
        for (const bulletinId of ['', 'null', [ID, OTHER]]) expect(listTicketsQuerySchema.safeParse({ bulletinId }).success).toBe(false);
      });

      it('takes a limit of 1 and of 100, the bounds of a page', () => {
        expect(listTicketsQuerySchema.parse({ limit: '1' }).limit).toBe(1);
        expect(listTicketsQuerySchema.parse({ limit: '100' }).limit).toBe(100);
      });
    });

    const item = {
      id: ID,
      number: 'IBU-1',
      productId: ID,
      ownerTeamId: OTHER,
      assigneeId: null,
      statusId: OTHER,
      statusCategory: 'OPEN',
      priority: 'NORMAL',
      topicId: null,
      source: 'API',
      contact: { contactId: OTHER, displayName: 'Jane Doe', companyId: null },
      createdAt: WHEN,
      lastMessageAt: WHEN,
      messageCount: 2,
      subject: null,
      excerpt: 'My invoice is wrong',
      discard: null,
      workflowVersion: 1,
      tagIds: [OTHER],
      companyTagIds: [],
    };

    // ADR-0091 §4: a row shows the ticket's tags and, apart, its company's; both always there (empty for none), ids only.
    it("carries the ticket's tags and its company's apart, never leaves either out, and takes ids only", () => {
      const tagged = { ...item, tagIds: [ID, OTHER], companyTagIds: [OTHER] };
      expect(ticketListSchema.parse({ items: [tagged], nextCursor: null }).items[0]).toMatchObject({ tagIds: [ID, OTHER], companyTagIds: [OTHER] });
      for (const field of ['tagIds', 'companyTagIds']) {
        const without: Record<string, unknown> = { ...item };
        delete without[field];
        expect(ticketListSchema.safeParse({ items: [without], nextCursor: null }).success, field).toBe(false);
        expect(ticketListSchema.safeParse({ items: [{ ...item, [field]: ['Riesgo de churn'] }], nextCursor: null }).success, field).toBe(false);
      }
    });

    // ADR-0078 §5: an imported row says where it came from and the number it had there; a row of a ticket opened here says nothing of it.
    it('carries where an imported row came from and its number there, and nothing for a ticket opened here', () => {
      const imported = { ...item, source: 'EMAIL', importedFrom: 'ZENDESK', externalNumber: '12345' };
      expect(ticketListSchema.parse({ items: [imported], nextCursor: null }).items[0]).toEqual(imported);
      expect(ticketListSchema.parse({ items: [item], nextCursor: null }).items[0]).not.toHaveProperty('externalNumber');
      expect(ticketListSchema.safeParse({ items: [{ ...imported, externalNumber: 'zendesk:12345' }], nextCursor: null }).success).toBe(false);
    });

    // ADR-0064 §5: the version of the workflow the ticket is in, so the board reads where a card can move without reading each ticket; null for a discarded one.
    it('carries the workflow version of a row, null for a ticket in no workflow, and never leaves it out', () => {
      expect(ticketListSchema.parse({ items: [item], nextCursor: null }).items[0]?.workflowVersion).toBe(1);
      expect(ticketListSchema.parse({ items: [{ ...item, workflowVersion: null, discard: { reason: 'SPAM', discardedAt: WHEN } }], nextCursor: null }).items[0]?.workflowVersion).toBeNull();
      const without: Record<string, unknown> = { ...item };
      delete without['workflowVersion'];
      expect(ticketListSchema.safeParse({ items: [without], nextCursor: null }).success).toBe(false);
      for (const bad of [0, 1.5, '1']) expect(ticketListSchema.safeParse({ items: [{ ...item, workflowVersion: bad }], nextCursor: null }).success).toBe(false);
    });

    // ADR-0058 §4: the SLA badge of a row and of the detail, read at the instant of the request. Optional: absent without clocks or while the product's SLA is off.
    const sla = {
      firstResponse: { state: 'MET', standing: 'MET', dueAt: null, breachedAt: null, metAt: WHEN },
      resolution: { state: 'RUNNING', standing: 'AT_RISK', dueAt: WHEN, breachedAt: null, metAt: null },
    };

    it('carries the SLA of a row when it has one, and refuses a state or a standing it does not know', () => {
      expect(ticketListSchema.parse({ items: [{ ...item, sla }], nextCursor: null }).items[0]?.sla).toEqual(sla);
      expect(ticketListSchema.parse({ items: [item], nextCursor: null }).items[0]).not.toHaveProperty('sla');
      for (const standing of ['ON_TIME', 'AT_RISK', 'BREACHED', 'PAUSED', 'MET', 'STOPPED']) {
        expect(ticketListSchema.safeParse({ items: [{ ...item, sla: { ...sla, resolution: { ...sla.resolution, standing } } }], nextCursor: null }).success).toBe(true);
      }
      expect(ticketListSchema.safeParse({ items: [{ ...item, sla: { ...sla, resolution: { ...sla.resolution, standing: 'LATE' } } }], nextCursor: null }).success).toBe(false);
      expect(ticketListSchema.safeParse({ items: [{ ...item, sla: { ...sla, resolution: { ...sla.resolution, state: 'SLEEPING' } } }], nextCursor: null }).success).toBe(false);
      // an allowlist: what the clock stores to count (its target, the minutes it counted) never leaves
      expect(JSON.stringify(ticketListSchema.parse({ items: [{ ...item, sla: { ...sla, resolution: { ...sla.resolution, targetMinutes: 480, elapsedMinutes: 30 } } }], nextCursor: null }))).not.toMatch(/targetMinutes|elapsedMinutes/);
    });

    it('carries the SLA in the agent view of the ticket too', () => {
      expect(agentTicketViewSchema.parse({ ...agentView, sla }).sla).toEqual(sla);
      expect(agentTicketViewSchema.parse(agentView)).not.toHaveProperty('sla');
    });

    // ADR-0060 §8.6, §8.8: the agent's detail names the SLA policy the clocks kept («Política eliminada»: no name, `policyDeleted`); nothing else ever carries it.
    it('carries the policy of the clocks in the agent detail only, never in a list row, the customer view or the customer list', () => {
      const named = { ...sla, policyId: OTHER, policyName: 'Premium', policyDeleted: false };
      const deleted = { ...sla, policyId: OTHER, policyName: null, policyDeleted: true };
      expect(agentTicketViewSchema.parse({ ...agentView, sla: named }).sla).toEqual(named);
      expect(agentTicketViewSchema.parse({ ...agentView, sla: deleted }).sla).toEqual(deleted);
      expect(agentTicketViewSchema.parse({ ...agentView, sla }).sla).toEqual(sla); // clocks from before ADR-0060 know no policy
      expect(JSON.stringify(ticketListSchema.parse({ items: [{ ...item, sla: named }], nextCursor: null }))).not.toMatch(/policy/i);
      expect(JSON.stringify(customerTicketViewSchema.parse({ ...customerView, sla: named, policyId: OTHER, policyName: 'Premium' }))).not.toMatch(/policy|Premium/i);
      expect(JSON.stringify(customerTicketListSchema.parse({ items: [], nextCursor: null, policyName: 'Premium' }))).not.toMatch(/policy/i);
    });

    it('lists tickets as the facts of each ticket and where the next page begins, null on the last', () => {
      expect(ticketListSchema.parse({ items: [item], nextCursor: 'abc' })).toEqual({ items: [item], nextCursor: 'abc' });
      expect(ticketListSchema.parse({ items: [], nextCursor: null })).toEqual({ items: [], nextCursor: null });
      expect(ticketListSchema.safeParse({ items: [item] }).success).toBe(false);
    });

    // A5: a discarded ticket is listed only when it is asked for (`discarded=true`), and then it says why and when it was discarded, as the agent view does.
    it('says why and when a discarded ticket was discarded, or null for the rest, and strips what the discard also holds', () => {
      const discarded = { ...item, discard: { reason: 'SPAM', discardedAt: WHEN } };
      expect(ticketListSchema.parse({ items: [{ ...discarded, discard: { ...discarded.discard, previous: { statusId: OTHER } } }], nextCursor: null }).items[0]).toEqual(discarded);
      expect(ticketListSchema.safeParse({ items: [{ ...item, discard: { reason: 'BORED', discardedAt: WHEN } }], nextCursor: null }).success).toBe(false);
      expect(ticketListSchema.safeParse({ items: [{ ...item, discard: undefined }], nextCursor: null }).success).toBe(false);
    });

    // A response schema is an allowlist (golden rules 2 and 7): the address of the requester, the messages and the counters of the
    // customer view never ride along, however the use case changes later.
    it('strips what a row does not declare: an address, a message, the external id', () => {
      const leaky = { ...item, contact: { ...item.contact, email: 'jane@acme.example.com' }, messages: [{ body: 'x' }], externalId: 'order-17', email: 'jane@acme.example.com' };
      const parsed = ticketListSchema.parse({ items: [leaky], nextCursor: null });
      expect(parsed.items[0]).toEqual(item);
      expect(JSON.stringify(parsed)).not.toMatch(/jane@acme|order-17/);
    });

    it.each([
      ['a status category outside the six', { statusCategory: 'DISCARDED' }],
      ['a priority outside the four', { priority: 'CRITICAL' }],
      ['a source that is not an intake source', { source: 'SLACK' }],
      ['a ticket without an owner team (triage is not listed)', { ownerTeamId: null }],
    ])('refuses a row with %s', (_, override) => {
      expect(ticketListSchema.safeParse({ items: [{ ...item, ...override }], nextCursor: null }).success).toBe(false);
    });
  });

  // ADR-0035 section 6: "mis tickets". A route of its own, GET /v1/me/tickets, so that the contract of GET /v1/tickets stays the agents' and does not change (ADR-0016):
  // each ticket as ADR-0034 section 6 tells it to its customer, without the messages.
  describe('the list of a customer (GET /v1/me/tickets)', () => {
    describe('listMyTicketsQuerySchema', () => {
      it('takes nothing: the first page of the tickets of the customer', () => {
        expect(listMyTicketsQuerySchema.parse({})).toEqual({});
      });

      it('takes a limit as the text of a query string, and a cursor', () => {
        expect(listMyTicketsQuerySchema.parse({ limit: '50', cursor: 'abc_-1' })).toEqual({ limit: 50, cursor: 'abc_-1' });
        expect(listMyTicketsQuerySchema.parse({ limit: '1' }).limit).toBe(1);
        expect(listMyTicketsQuerySchema.parse({ limit: '100' }).limit).toBe(100);
      });

      // The filters are the agents': the product and the contact are the token's, and a status category would reveal what the view hides (conflict C14).
      it.each([
        ['a filter by a status category: the customer does not see the status of a ticket (conflict C14)', { statusCategory: 'OPEN' }],
        ['a filter by an assignee', { assignee: 'me' }],
        ['a filter by a team', { ownerTeamId: ID }],
        ['a filter by a product: it is the one of the token', { productId: ID }],
        ['a parameter nobody declared', { sort: 'asc' }],
        ['a limit of zero', { limit: '0' }],
        ['a limit over a hundred', { limit: '101' }],
        ['a limit that is not a whole number', { limit: '2.5' }],
        ['an empty cursor', { cursor: '' }],
        ['a cursor of more than 200 characters', { cursor: 'a'.repeat(201) }],
      ])('refuses %s', (_, query) => {
        expect(listMyTicketsQuerySchema.safeParse(query).success).toBe(false);
      });
    });

    const row = { id: ID, number: 'IBU-1042', createdAt: WHEN, origin: null, subject: 'No puedo entrar', statusCategory: 'OPEN' };

    it('lists the tickets of the customer as the customer reads one (id, number, when it was opened) and where it came from, and where the next page begins', () => {
      const followUp = { ...row, id: OTHER, origin: { kind: 'FOLLOW_UP', ticketId: ID } };
      expect(customerTicketListSchema.parse({ items: [followUp, row], nextCursor: 'abc' })).toEqual({ items: [followUp, row], nextCursor: 'abc' });
      expect(customerTicketListSchema.parse({ items: [], nextCursor: null }).nextCursor).toBeNull();
      expect(customerTicketListSchema.safeParse({ items: [row] }).success).toBe(false);
    });

    // A response schema is an allowlist (golden rules 2 and 7): what the customer's view hides (ADR-0034 section 6, conflict C14) never rides along.
    it('strips what the customer does not see: the status id, the working subject, the assignee, the team, the counters, the last activity, the messages and the address', () => {
      const leaky = { ...row, statusId: ID, originalSubject: 'x', excerpt: 'y', assigneeId: OTHER, ownerTeamId: OTHER, messageCount: 5, lastMessageAt: WHEN, messages: [{ body: 'x' }], contact: { email: 'jane@acme.example.com' }, origin: { kind: 'SPLIT', ticketId: ID, messageId: OTHER } };
      const parsed = customerTicketListSchema.parse({ items: [leaky], nextCursor: null });
      expect(parsed.items[0]).toEqual({ ...row, origin: { kind: 'SPLIT', ticketId: ID } }); // the ticket it was split from, not the message
      expect(JSON.stringify(parsed)).not.toMatch(/statusId|originalSubject|excerpt|assigneeId|ownerTeamId|messageCount|lastMessageAt|jane@acme/);
    });

    it.each([
      ['an origin that is not one of the two kinds', { origin: { kind: 'DUPLICATE', ticketId: ID } }],
      ['an origin without the ticket', { origin: { kind: 'FOLLOW_UP' } }],
      ['a number that is not text', { number: 1042 }],
      ['no origin key at all: it is null when there is none', { origin: undefined }],
      ['no subject (ADR-0043)', { subject: undefined }],
      ['no status category (ADR-0043)', { statusCategory: undefined }],
      ['a status category outside the six', { statusCategory: 'DISCARDED' }],
    ])('refuses a row with %s', (_, override) => {
      expect(customerTicketListSchema.safeParse({ items: [{ ...row, ...override }], nextCursor: null }).success).toBe(false);
    });
  });

  it('refuses a customer view that names an author that is neither the customer nor the support', () => {
    expect(customerTicketViewSchema.safeParse({ ...customerView, messages: [{ id: OTHER, author: 'AGENT', body: 'x', createdAt: WHEN }] }).success).toBe(false);
  });
});

describe('replies to the customer (ADR-0008, ADR-0048)', () => {
  it('takes only the text of a reply: never a visibility, an author or a signature', async () => {
    const { replyRequestSchema } = await import('../index.js');
    expect(replyRequestSchema.safeParse({ body: 'Refunded' }).success).toBe(true);
    expect(replyRequestSchema.safeParse({ body: '' }).success).toBe(false);
    expect(replyRequestSchema.safeParse({ body: 'x', visibility: 'INTERNAL' }).success).toBe(false);
    expect(replyRequestSchema.safeParse({ body: 'x', signature: 'Ada' }).success).toBe(false);
  });

  it('takes the optional mark «Esperar respuesta del cliente» on a reply only (ADR-0058 §3), as a boolean', async () => {
    const { noteRequestSchema, replyRequestSchema } = await import('../index.js');
    expect(replyRequestSchema.parse({ body: 'We asked the team', awaitCustomerReply: true })).toEqual({ body: 'We asked the team', awaitCustomerReply: true });
    expect(replyRequestSchema.safeParse({ body: 'x', awaitCustomerReply: 'yes' }).success).toBe(false);
    expect(replyRequestSchema.safeParse({ body: '', awaitCustomerReply: true }).success).toBe(false);
    expect(noteRequestSchema.safeParse({ body: 'x', awaitCustomerReply: true }).success).toBe(false);
  });

  it('describes the delivery of a reply with closed sets', async () => {
    const { replyDeliverySchema } = await import('../index.js');
    const delivery = { status: 'FAILED', sendAt: '2026-06-01T12:00:10.000Z', sentAt: null, failureReason: 'RETRIES_EXHAUSTED', signature: 'Ada · Acme', waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null };
    expect(replyDeliverySchema.safeParse(delivery).success).toBe(true);
    expect(replyDeliverySchema.safeParse({ ...delivery, status: 'BOUNCED' }).success).toBe(false);
    expect(replyDeliverySchema.safeParse({ ...delivery, viaMcpClient: 'claude' }).success).toBe(true); // ADR-0153 §9: optional, an OAuth client id
    expect(replyDeliverySchema.safeParse({ ...delivery, viaMcpClient: 'slackbot' }).success).toBe(false);
    expect(replyDeliverySchema.safeParse({ ...delivery, failureReason: 'mailbox full' }).success).toBe(false);
    expect(replyDeliverySchema.safeParse({ ...delivery, failureReason: 'ATTACHMENTS_NOT_CLEARED' }).success).toBe(true); // ADR-0049 §5
    expect(replyDeliverySchema.safeParse({ ...delivery, failureReason: 'ATTACHMENTS_EXPIRED' }).success).toBe(true); // ADR-0072 §8
    expect(replyDeliverySchema.safeParse({ ...delivery, sentAt: '2026-06-01T12:00:12.000Z', failureReason: 'BOUNCED' }).success).toBe(true); // ADR-0061 §4: a SENT reply that bounced
  });

  it('names the common reply a reply belongs to by its id only, null for any other and optional for older answers (ADR-0076 §5)', async () => {
    const { replyDeliverySchema } = await import('../index.js');
    const delivery = { status: 'SCHEDULED', sendAt: '2026-06-01T12:00:10.000Z', sentAt: null, failureReason: null, signature: null, waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null };
    const commonReplyId = '00000000-0000-7000-8000-0000000000f9';
    expect(replyDeliverySchema.parse({ ...delivery, commonReplyId })).toEqual({ ...delivery, commonReplyId });
    expect(replyDeliverySchema.parse({ ...delivery, commonReplyId: null })).toEqual({ ...delivery, commonReplyId: null });
    expect(replyDeliverySchema.parse(delivery)).toEqual(delivery);
    expect(replyDeliverySchema.safeParse({ ...delivery, commonReplyId: 'outage' }).success).toBe(false);
  });

  // ADR-0061 §4, §6: why a reply bounced is a code of a closed set, never the text of the report; a delay is an instant.
  it('carries the bounce code of a bounced reply and when its delivery was last reported delayed', async () => {
    const { replyDeliverySchema } = await import('../index.js');
    const bounced = { status: 'FAILED', sendAt: '2026-06-01T12:00:10.000Z', sentAt: '2026-06-01T12:00:12.000Z', failureReason: 'BOUNCED', signature: null, waitingForChannelSince: null, bounceCode: 'MAILBOX_FULL', deliveryDelayedAt: null };
    expect(replyDeliverySchema.parse(bounced)).toEqual(bounced);
    expect(replyDeliverySchema.safeParse({ ...bounced, bounceCode: '552 5.2.2 mailbox full' }).success).toBe(false);
    expect(replyDeliverySchema.safeParse({ ...bounced, bounceCode: undefined }).success).toBe(false);
    expect(replyDeliverySchema.parse({ ...bounced, status: 'SENT', failureReason: null, bounceCode: null, deliveryDelayedAt: '2026-06-01T13:00:00.000Z' }).deliveryDelayedAt).toBe('2026-06-01T13:00:00.000Z');
    expect(replyDeliverySchema.safeParse({ ...bounced, deliveryDelayedAt: 'yesterday' }).success).toBe(false);
  });
});

// ADR-0061 §8: the detail says that the contact's address bounced, with the date and the code, and never the address (golden rule 7, ADR-0057).
describe('the bounced-address flag of the ticket\'s contact', () => {
  it('is optional, carries the date and the code, and strips anything else, an address included', async () => {
    const { agentTicketViewSchema } = await import('../index.js');
    const contact = { contactId: '00000000-0000-7000-8000-0000000000a1', displayName: 'Jane', companyId: null };
    const shape = agentTicketViewSchema.shape.contact;
    expect(shape.parse(contact)).toEqual(contact);
    const addressBounce = { bouncedAt: '2026-06-01T12:00:00.000Z', code: 'UNKNOWN_RECIPIENT' };
    expect(shape.parse({ ...contact, addressBounce: { ...addressBounce, email: 'jane@example.org' } })).toEqual({ ...contact, addressBounce });
    expect(shape.safeParse({ ...contact, addressBounce: { ...addressBounce, code: '550 5.1.1' } }).success).toBe(false);
    expect(shape.safeParse({ ...contact, addressBounce: null }).success).toBe(false);
  });
});

describe('attachments (ADR-0049)', () => {
  const FILE = '00000000-0000-7000-8000-0000000000f1';
  const OTHER_FILE = '00000000-0000-7000-8000-0000000000f2';

  it('lets a note and a reply carry files, and have no text when they do (ADR-0049 §7)', async () => {
    const { noteRequestSchema, replyRequestSchema } = await import('../index.js');
    for (const schema of [noteRequestSchema, replyRequestSchema]) {
      expect(schema.parse({ body: 'See attached', attachmentIds: [FILE, OTHER_FILE] })).toEqual({ body: 'See attached', attachmentIds: [FILE, OTHER_FILE] });
      expect(schema.safeParse({ body: '', attachmentIds: [FILE] }).success).toBe(true);
      expect(schema.safeParse({ body: '  ', attachmentIds: [] }).success).toBe(false);
      expect(schema.safeParse({ body: '' }).success).toBe(false);
      expect(schema.safeParse({ body: 'x', attachmentIds: ['report.pdf'] }).success).toBe(false);
      expect(schema.safeParse({ body: 'x', attachments: [{ filename: 'a.pdf' }] }).success).toBe(false);
    }
  });

  it('answers an upload with what the panel shows, never where the bytes are', async () => {
    const { attachmentSchema } = await import('../index.js');
    const uploaded = { id: FILE, filename: 'Captura.png', contentType: 'image/png', size: 1024, scanStatus: 'NOT_SCANNED', expiredAt: null };
    expect(attachmentSchema.parse({ ...uploaded, sha256: 'abc', storageKey: 'org/x', url: 'https://s3.example/x' })).toEqual(uploaded);
    expect(attachmentSchema.safeParse({ ...uploaded, scanStatus: 'MAYBE' }).success).toBe(false);
  });

  // ADR-0072 §8: an expired file keeps its type and size, and loses its name; the name is null exactly when expiredAt is set.
  it('describes an expired file without its name, and a name only when it has not expired', async () => {
    const { attachmentSchema } = await import('../index.js');
    const expired = { id: FILE, filename: null, contentType: 'application/pdf', size: 1024, scanStatus: 'CLEAN', expiredAt: '2027-01-11T03:00:00.000Z' };
    expect(attachmentSchema.parse(expired)).toEqual(expired);
    expect(attachmentSchema.safeParse({ ...expired, filename: 'factura.pdf' }).success).toBe(false);
    expect(attachmentSchema.safeParse({ ...expired, expiredAt: null }).success).toBe(false);
    expect(attachmentSchema.safeParse({ ...expired, expiredAt: 'yesterday' }).success).toBe(false);
  });

  it('lists the files of each message in the views, and strips where their bytes are', async () => {
    const { agentTicketViewSchema, customerTicketViewSchema } = await import('../index.js');
    const file = { id: FILE, filename: 'factura.pdf', contentType: 'application/pdf', size: 10, scanStatus: 'NOT_SCANNED', expiredAt: null };
    const message = { id: OTHER_FILE, author: 'SUPPORT', body: '', createdAt: '2026-10-11T12:00:00.000Z' };
    expect(customerTicketViewSchema.shape.messages.element.parse({ ...message, attachments: [{ ...file, url: 'https://x' }] }).attachments).toEqual([file]);
    expect(customerTicketViewSchema.shape.messages.element.safeParse(message).success).toBe(true); // optional for the clients built before files
    expect(agentTicketViewSchema.shape.messages.element.safeParse({ ...message, author: { type: 'AGENT', id: FILE }, visibility: 'INTERNAL', reply: null }).success).toBe(false);
  });
});

describe('ticketSlaSchema (ADR-0135 §5)', () => {
  const clock = { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-12-02T10:00:00.000Z', breachedAt: null, metAt: null };

  it('takes a ticket with both clocks as before', () => {
    expect(ticketSlaSchema.safeParse({ firstResponse: clock, resolution: clock }).success).toBe(true);
  });

  it('takes `firstResponse: null` for a ticket without a live first-response clock, and still needs the resolution', () => {
    expect(ticketSlaSchema.safeParse({ firstResponse: null, resolution: clock }).success).toBe(true);
    expect(ticketSlaSchema.safeParse({ firstResponse: clock, resolution: null }).success).toBe(false);
    expect(ticketSlaSchema.safeParse({ resolution: clock }).success).toBe(false);
  });
});
