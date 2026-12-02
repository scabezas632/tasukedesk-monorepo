import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { InMemoryTicketFactsReader } from '../../../../test/in-memory/in-memory-ticket-facts.reader.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { ListTicketsError, ListTicketsQuery, TicketListItem, TicketPage } from '../../../ticketing/application/list-tickets.js';
import type { SearchTicketsError, SearchTicketsQuery, TicketSearchPage } from '../../../ticketing/application/search-tickets.js';
import { InvalidTicketQueryError, TicketListNotAllowedError } from '../../../ticketing/domain/ticketing.errors.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { McpContentKind } from '../../../shared/kernel/mcp-content.js';
import type { TicketDataCatalog } from '../../../ticketing/application/ports/ticket-data.reader.js';
import { customFieldFilterClauseOf } from '../../../ticketing/domain/ticket-custom-field-filter.js';
import { CustomFieldFilterNeedsProductError } from '../../../ticketing/domain/ticketing.errors.js';
import { SearchTicketFacts } from '../search-ticket-facts.js';
import type { TicketSearchFilters, TicketSearchView } from '../search-ticket-facts.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const CANARY = 'CANARY';
const COMPANY = '00000000-0000-7000-8000-0000000000f1';
const CONTACT = '00000000-0000-7000-8000-0000000000c1';
const EMAIL = 'jane@acme.example.com';
const CLIENT: McpClientId = 'claude';
const TAG_VIP = '00000000-0000-7000-8000-00000000aa01';
const TAG_OLD = '00000000-0000-7000-8000-00000000aa02';
const FIELD_PLAN = '00000000-0000-7000-8000-00000000ff01';
const FIELD_SITE = '00000000-0000-7000-8000-00000000ff02';
const FIELD_DUE = '00000000-0000-7000-8000-00000000ff03';
const TAG_VIP_TWIN = '00000000-0000-7000-8000-00000000aa03';
let catalog: TicketDataCatalog;
const baseCatalog: TicketDataCatalog = {
  tags: [
    { id: TAG_VIP, name: 'VIP', archived: false },
    { id: TAG_OLD, name: 'Obra Las Condes', archived: true },
  ],
  fields: [
    { fieldId: FIELD_PLAN, key: 'plan', label: 'Plan', type: 'SELECT', archived: false, options: [{ value: 'pro', label: 'Pro' }] },
    { fieldId: FIELD_SITE, key: 'site', label: 'Site', type: 'TEXT', archived: false },
    { fieldId: FIELD_DUE, key: 'due', label: 'Due', type: 'DATE', archived: true },
  ],
};
const at = new Date('2026-11-09T10:00:00Z');
const clock = (standing: 'ON_TIME' | 'AT_RISK' | 'BREACHED') => ({ state: 'RUNNING' as const, standing, dueAt: at, breachedAt: null, metAt: null });

const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000c9', productId: PRODUCT, companyScope: false };

const ticketId = (n: number): string => `00000000-0000-7000-8000-00000000e${String(n).padStart(3, '0')}`;

/** A row of the panel's list, with a canary in every text a person wrote: none of it may reach a tool's answer except through the facts reader. */
const itemOf = (n: number): TicketListItem => ({
  id: ticketId(n),
  number: `BIL-${n}`,
  productId: PRODUCT,
  ownerTeamId: '00000000-0000-7000-8000-0000000000d1',
  assigneeId: AGENT,
  statusId: '00000000-0000-7000-8000-0000000000s1',
  statusCategory: 'OPEN',
  priority: 'URGENT',
  topicId: null,
  source: 'EMAIL',
  contact: { contactId: '00000000-0000-7000-8000-0000000000c9', displayName: `${CANARY} jane@acme.example.com`, companyId: null },
  createdAt: at,
  lastMessageAt: at,
  messageCount: 1,
  subject: `${CANARY} raw subject`,
  excerpt: `${CANARY} excerpt`,
  discard: null,
  workflowVersion: 1,
  tagIds: [],
  companyTagIds: [],
  sla: { firstResponse: clock('BREACHED'), resolution: clock('AT_RISK') },
});

/** ADR-0077 §2–§3, ADR-0103 §1: `search_tickets` is the panel's `ListTickets` as the agent who asks, with closed filters, answering facts only. */
describe('SearchTicketFacts', () => {
  let facts: InMemoryTicketFactsReader;
  let page: Result<TicketPage, ListTicketsError>;
  let asked: ListTicketsQuery[];
  let prefixes: Record<string, string>;
  let companies: Record<string, string>;
  let contacts: Record<string, string>;
  let query: SearchTicketFacts;
  let logger: FakeAppLogger;
  /** The search of an actor whose list answers: what a refusal of the actor or the scope also answers. */
  let kinds: readonly McpContentKind[];
  let kindsAsked: { client: McpClientId; productId: string | null }[];
  let catalogsAsked: string[];
  let found: Result<TicketSearchPage, SearchTicketsError>;
  let searched: SearchTicketsQuery[];
  /** The products where the client and the product allow the conversation (ADR-0104 §6), and what was asked of them. */
  let conversationIn: readonly string[];
  let productsAsked: { client: McpClientId; productIds: readonly string[]; kind: McpContentKind }[];
  const search = async (q: { actor: ActorRef; client: McpClientId; scopes?: readonly string[]; filters: TicketSearchFilters }): Promise<TicketSearchView> => expectOk(await query.execute(q));

  beforeEach(() => {
    facts = new InMemoryTicketFactsReader();
    for (const n of [1, 2]) {
      facts.put({ ticketId: ticketId(n), number: `BIL-${n}`, productName: 'Billing', subject: "Invoice for [customer's e-mail]", contactName: 'Jane Doe', companyName: 'Acme', statusName: 'Abierto', topicName: null, assigneeName: 'Ana' });
    }
    page = Ok({ items: [itemOf(1), itemOf(2)], nextCursor: null });
    asked = [];
    prefixes = { BIL: PRODUCT, OTH: '00000000-0000-7000-8000-0000000000b2' };
    companies = { [COMPANY]: COMPANY, 'Acme SpA': COMPANY };
    contacts = { [EMAIL]: CONTACT };
    logger = new FakeAppLogger();
    kinds = ['ticketData'];
    catalog = baseCatalog;
    kindsAsked = [];
    catalogsAsked = [];
    found = Ok({ items: [itemOf(1), itemOf(2)], degraded: false, truncated: false });
    searched = [];
    conversationIn = [PRODUCT];
    productsAsked = [];
    query = new SearchTicketFacts({
      access: {
        kindsFor: (client, productId) => (kindsAsked.push({ client, productId }), Promise.resolve(kinds)),
        kindsInAnyOf: (_client, productIds) => Promise.resolve(productIds.length > 0 ? kinds : []),
        productsAllowing: (client, productIds, kind) => (productsAsked.push({ client, productIds, kind }), Promise.resolve(productIds.filter((id) => conversationIn.includes(id)))),
      },
      search: { execute: (q) => (searched.push(q), Promise.resolve(found)) },
      data: { catalogOf: (productId) => (catalogsAsked.push(productId), Promise.resolve(catalog)) },
      tickets: { execute: (q) => (asked.push(q), Promise.resolve(page)) },
      facts,
      products: { idOfPrefix: (prefix: string): Promise<Option<string>> => Promise.resolve(prefix in prefixes ? Some(prefixes[prefix] as string) : None) },
      companies: { idOf: (idOrName: string): Promise<Option<string>> => Promise.resolve(idOrName in companies ? Some(companies[idOrName] as string) : None) },
      contacts: { idOfEmail: (email: string): Promise<Option<string>> => Promise.resolve(email in contacts ? Some(contacts[email] as string) : None) },
      logger,
    });
  });

  it('asks the panel list as the agent, with the filters translated and at most 10 rows in the panel order', async () => {
    await search({ actor: agent, client: CLIENT, filters: { product: 'BIL', statusCategories: ['OPEN', 'ON_HOLD'], assignedToMe: true, number: 'BIL-1', priorities: ['URGENT'], breached: true, slaAtRisk: true } });

    expect(asked).toEqual([
      { actor: agent, sort: 'triage', limit: 10, productId: PRODUCT, statusCategories: ['OPEN', 'ON_HOLD'], assignees: ['me'], number: 'BIL-1', priorities: ['URGENT'], breached: true, slaAtRisk: true },
    ]);
  });

  // ADR-0128 §1-§2, §4: the size of the page, the cursor of the list and the date ranges go to the list as asked; the next page is the list's own cursor.
  it('asks the list for the page size, the cursor and the date ranges, and answers where the next page begins', async () => {
    page = Ok({ items: [itemOf(1), itemOf(2)], nextCursor: 'after-2' });
    const ranges = { createdFrom: '2026-11-01T03:00:00Z', createdTo: '2026-12-01T03:00:00Z', solvedFrom: '2026-11-15T03:00:00Z', solvedTo: '2026-11-20T03:00:00Z' };

    const view = await search({ actor: agent, client: CLIENT, filters: { limit: 2, cursor: 'after-0', ...ranges } });

    expect(asked).toEqual([{ actor: agent, sort: 'triage', limit: 2, cursor: 'after-0', ...ranges }]);
    expect(view.nextCursor).toBe('after-2');
    expect(view.tickets.map((ticket) => ticket.number)).toEqual(['BIL-1', 'BIL-2']);
  });

  it('answers no next page on the last one, and 10 rows when no size is asked', async () => {
    const view = await search({ actor: agent, client: CLIENT, filters: {} });

    expect(asked[0]?.limit).toBe(10);
    expect(view.nextCursor).toBeNull();
  });

  // A cursor of another search or a range that ends before it starts is the assistant's mistake, not a failure: refused as such, and not logged as one.
  it.each(['cursor', 'createdTo', 'solvedTo'] as const)('refuses a %s the list refuses as an argument error, logging nothing', async (field) => {
    page = Err(new InvalidTicketQueryError(field));

    const refused = expectErr(await query.execute({ actor: agent, client: CLIENT, filters: { cursor: 'stale' } }), InvalidTicketQueryError);

    expect(refused.field).toBe(field);
    expect([...logger.errors, ...logger.warnings]).toEqual([]);
  });

  it('asks without filters for no filters, and treats false flags as no filter', async () => {
    await search({ actor: agent, client: CLIENT, filters: { assignedToMe: false, breached: false, slaAtRisk: false } });

    expect(asked).toEqual([{ actor: agent, sort: 'triage', limit: 10 }]);
  });

  it('answers each row as facts, names in place of ids, with its SLA standing', async () => {
    const view = await search({ actor: agent, client: CLIENT, filters: {} });

    expect(view).toEqual({
      productId: null,
      nextCursor: null,
      tickets: [1, 2].map((n) => ({
        ticketId: ticketId(n),
        productId: PRODUCT,
        number: `BIL-${n}`,
        productName: 'Billing',
        subject: "Invoice for [customer's e-mail]",
        contactName: 'Jane Doe',
        companyName: 'Acme',
        statusName: 'Abierto',
        statusCategory: 'OPEN',
        priority: 'URGENT',
        topicName: null,
        assigneeName: 'Ana',
        sla: { firstResponse: 'BREACHED', resolution: 'AT_RISK' },
      })),
    });
    expect(JSON.stringify(view)).not.toContain(CANARY);
    expect(JSON.stringify(view)).not.toContain('acme.example.com');
  });

  // ADR-0135 §5: a row without a live first-response clock has `firstResponse: null` in its SLA.
  it('answers `firstResponse: null` for a row without a live first-response clock', async () => {
    page = Ok({ items: [{ ...itemOf(1), sla: { firstResponse: null, resolution: clock('AT_RISK') } }], nextCursor: null });

    const view = await search({ actor: agent, client: CLIENT, filters: {} });

    expect(view.tickets.map((ticket) => ticket.sla)).toEqual([{ firstResponse: null, resolution: 'AT_RISK' }]);
  });

  it('names the product it filtered by, for the link', async () => {
    expect((await search({ actor: agent, client: CLIENT, filters: { product: 'BIL' } })).productId).toBe(PRODUCT);
  });

  it('answers no SLA for a row without clocks, and leaves out a row whose facts are gone', async () => {
    const withoutSla: TicketListItem = { ...itemOf(1) };
    delete (withoutSla as { sla?: unknown }).sla;
    page = Ok({ items: [withoutSla, itemOf(3)], nextCursor: null });

    const view = await search({ actor: agent, client: CLIENT, filters: {} });

    expect(view.tickets.map((ticket) => [ticket.number, ticket.sla])).toEqual([['BIL-1', null]]);
  });

  it('answers an unknown prefix exactly like a search with no matches, without asking the list', async () => {
    const unknown = await search({ actor: agent, client: CLIENT, filters: { product: 'ZZZ' } });
    page = Ok({ items: [], nextCursor: null });
    const empty = await search({ actor: agent, client: CLIENT, filters: { product: 'BIL' } });

    expect(unknown).toEqual({ productId: null, tickets: [], nextCursor: null });
    expect(empty.tickets).toEqual(unknown.tickets);
    expect(asked).toHaveLength(1);
  });

  it('answers a product the agent has no role in exactly like an unknown prefix: nothing says it exists', async () => {
    const elsewhere = await search({ actor: agent, client: CLIENT, filters: { product: 'OTH' } });
    const unknown = await search({ actor: agent, client: CLIENT, filters: { product: 'ZZZ' } });

    expect(elsewhere).toEqual(unknown);
    expect(asked).toEqual([]);
  });

  it('answers nothing to anyone but an agent, before reading anything', async () => {
    expect(await search({ actor: customer, client: CLIENT, filters: {} })).toEqual({ productId: null, tickets: [], nextCursor: null });
    expect(asked).toEqual([]);
  });

  it('answers nothing when the list refuses the actor, and logs nothing', async () => {
    page = Err(new TicketListNotAllowedError());

    expect(await search({ actor: agent, client: CLIENT, filters: {} })).toEqual({ productId: null, tickets: [], nextCursor: null });
    expect(logger.errors).toEqual([]);
  });

  it('fails when the list refuses the query for anything but the actor, with one log line that names only the error', async () => {
    page = Err(new InvalidTicketQueryError('number'));

    const result = await query.execute({ actor: agent, client: CLIENT, filters: { product: 'BIL', number: 'BIL-1' } });

    expect(result.isErr() && result.unwrapErr()).toBeInstanceOf(InvalidTicketQueryError);
    expect(logger.errors).toEqual([{ event: 'mcp_ticket_search_failed', fields: { errorName: 'InvalidTicketQueryError' } }]);
  });
  describe('by company and by the exact contact e-mail (ADR-0121 §6)', () => {
    it('asks the list for the company and the contact the lookups name, inside the agent scope', async () => {
      await search({ actor: agent, client: CLIENT, filters: { company: 'Acme SpA', contactEmail: EMAIL } });

      expect(asked).toEqual([{ actor: agent, sort: 'triage', limit: 10, companyId: COMPANY, contactId: CONTACT }]);
    });

    it('answers an unknown company or e-mail exactly like a known one without visible tickets, without asking the list', async () => {
      page = Ok({ items: [], nextCursor: null });
      const known = await search({ actor: agent, client: CLIENT, filters: { product: 'BIL', company: 'Acme SpA', contactEmail: EMAIL } });
      asked = [];

      const unknownCompany = await search({ actor: agent, client: CLIENT, filters: { product: 'BIL', company: 'Nobody Ltd', contactEmail: EMAIL } });
      const unknownEmail = await search({ actor: agent, client: CLIENT, filters: { product: 'BIL', company: 'Acme SpA', contactEmail: 'nobody@acme.example.com' } });

      expect(known).toEqual({ productId: PRODUCT, tickets: [], nextCursor: null });
      expect([unknownCompany, unknownEmail]).toEqual([known, known]);
      expect(asked).toEqual([]);
    });

    it('never logs the e-mail, not even when the list fails', async () => {
      page = Err(new InvalidTicketQueryError('contactId'));

      await query.execute({ actor: agent, client: CLIENT, filters: { contactEmail: EMAIL } });

      expect(logger.errors).toEqual([{ event: 'mcp_ticket_search_failed', fields: { errorName: 'InvalidTicketQueryError' } }]);
      expect(JSON.stringify(logger.lines())).not.toContain('acme.example.com');
    });
  });

  /**
   * ADR-0104 §6: with a text, the panel's text search as the agent: number, working subject and name of the contact always; public messages only in the products
   * where the client and the product allow the conversation; never internal notes; never a sign that there are more matches.
   */
  describe('the text', () => {
    const OTHER = '00000000-0000-7000-8000-0000000000b2';
    const twoProducts: ActorRef = { ...agent, memberships: [{ productId: PRODUCT, role: 'AGENT' }, { productId: OTHER, role: 'AGENT' }] };
    const publicIn = (productIds: readonly string[]) => ({ messages: { visibility: 'PUBLIC', productIds } });

    it('asks the panel search as the agent, with the filters, at most 10 rows, and never the list', async () => {
      await search({ actor: agent, client: CLIENT, filters: { text: 'factura', product: 'BIL', statusCategories: ['OPEN'], assignedToMe: true, priorities: ['URGENT'], breached: true, slaAtRisk: true } });

      expect(searched).toEqual([
        { actor: agent, text: 'factura', limit: 10, productId: PRODUCT, statusCategories: ['OPEN'], assignees: ['me'], priorities: ['URGENT'], breached: true, slaAtRisk: true, restriction: publicIn([PRODUCT]) },
      ]);
      expect(asked).toEqual([]);
    });

    it('asks the search for the page size and the cursor it answered before', async () => {
      await search({ actor: agent, client: CLIENT, filters: { text: 'factura', limit: 50, cursor: 'offset-50', createdFrom: '2026-11-01T03:00:00Z' } });

      expect(searched[0]).toMatchObject({ text: 'factura', limit: 50, cursor: 'offset-50', createdFrom: '2026-11-01T03:00:00Z' });
    });

    it('matches public messages only in the products where the client and the product allow the conversation, of the products searched', async () => {
      conversationIn = [OTHER];
      await search({ actor: twoProducts, client: CLIENT, filters: { text: 'factura' } });
      await search({ actor: twoProducts, client: CLIENT, filters: { text: 'factura', product: 'BIL' } });

      expect(productsAsked).toEqual([
        { client: CLIENT, productIds: [PRODUCT, OTHER], kind: 'conversation' },
        { client: CLIENT, productIds: [PRODUCT], kind: 'conversation' },
      ]);
      expect(searched.map((q) => q.restriction)).toEqual([publicIn([OTHER]), publicIn([])]);
    });

    it('matches the fields of the tickets only for an agent without a role in any product (a tenant administrator), without asking the switches', async () => {
      const admin = { ...agent, tenantAdmin: true, memberships: [] } as ActorRef;
      await search({ actor: admin, client: CLIENT, filters: { text: 'factura' } });

      expect(searched.map((q) => q.restriction)).toEqual([publicIn([])]);
      expect(productsAsked).toEqual([]);
    });

    it('matches the fields of the tickets only for a token without `mcp:conversation`, without asking the switches', async () => {
      await search({ actor: agent, client: CLIENT, scopes: ['mcp:tickets'], filters: { text: 'factura' } });
      await search({ actor: agent, client: CLIENT, scopes: ['mcp:tickets', 'mcp:conversation'], filters: { text: 'factura' } });

      expect(searched.map((q) => q.restriction)).toEqual([publicIn([]), publicIn([PRODUCT])]);
      expect(productsAsked).toHaveLength(1);
    });

    it('combines the text with the ticket data filters, resolved as without it', async () => {
      await search({ actor: agent, client: CLIENT, scopes: ['mcp:tickets', 'mcp:ticket-data'], filters: { text: 'factura', product: 'BIL', tags: ['VIP'] } });

      expect(searched).toEqual([{ actor: agent, text: 'factura', limit: 10, productId: PRODUCT, tagIds: [TAG_VIP], restriction: publicIn([]) }]);
    });

    // ADR-0128 §2, ADR-0104 §6: the next page of the matches inside the agent's scope, never whether the engine stopped at its cap before the scope (`truncated`).
    it('answers the next page of the matches, never that the engine was truncated or degraded', async () => {
      found = Ok({ items: [itemOf(1)], nextCursor: 'next', degraded: true, truncated: true });

      const view = await search({ actor: agent, client: CLIENT, filters: { text: 'factura' } });

      expect(Object.keys(view).sort()).toEqual(['nextCursor', 'productId', 'tickets']);
      expect(view.nextCursor).toBe('next');
      expect(view.tickets.map((ticket) => ticket.number)).toEqual(['BIL-1']);
      expect(JSON.stringify(view)).not.toMatch(/truncat|degraded/i);
    });

    it('answers no next page when the search has none, whatever the engine says of its cap', async () => {
      found = Ok({ items: [itemOf(1)], degraded: false, truncated: true });

      expect((await search({ actor: agent, client: CLIENT, filters: { text: 'factura' } })).nextCursor).toBeNull();
    });

    it('answers nothing when the search refuses the actor; a failure is logged by its name only, never with the text', async () => {
      found = Err(new TicketListNotAllowedError());
      expect(await search({ actor: agent, client: CLIENT, filters: { text: 'CANARY factura' } })).toEqual({ productId: null, tickets: [], nextCursor: null });

      found = Err(new InvalidTicketQueryError('limit'));
      const failed = await query.execute({ actor: agent, client: CLIENT, filters: { text: 'CANARY factura' } });

      expect(failed.isErr() && failed.unwrapErr()).toBeInstanceOf(InvalidTicketQueryError);
      expect(logger.errors).toEqual([{ event: 'mcp_ticket_search_failed', fields: { errorName: 'InvalidTicketQueryError' } }]);
      expect(JSON.stringify([logger.errors, logger.warnings, logger.infos])).not.toContain(CANARY);
    });
  });

  /** ADR-0104 §6: tags and custom fields as exact filters, within one product, resolved to ids against its catalog, only with the ticket data's keys and scope. */
  describe('the ticket data filters', () => {
    const SCOPES = ['mcp:tickets', 'mcp:ticket-data'];

    it('resolves the names and keys against the product catalog and asks the panel list with the ids', async () => {
      await search({
        actor: agent,
        client: CLIENT,
        scopes: SCOPES,
        filters: { product: 'BIL', tags: [' vip ', 'obra las condes'], companyTags: ['VIP'], fields: [{ key: 'plan', op: 'is', value: 'pro' }, { key: 'due', op: 'gte', value: '2026-11-01' }] },
      });

      expect(kindsAsked).toEqual([{ client: CLIENT, productId: PRODUCT }]);
      expect(catalogsAsked).toEqual([PRODUCT]);
      expect(asked).toEqual([
        {
          actor: agent,
          sort: 'triage',
          limit: 10,
          productId: PRODUCT,
          tagIds: [TAG_VIP, TAG_OLD],
          companyTagIds: [TAG_VIP],
          customFields: [`${FIELD_PLAN}:is:pro`, `${FIELD_DUE}:gte:2026-11-01`],
        },
      ]);
    });

    it('answers the resolved filters with the rows, for the link to the panel', async () => {
      const view = await search({ actor: agent, client: CLIENT, scopes: SCOPES, filters: { product: 'BIL', tags: ['VIP'], fields: [{ key: 'plan', op: 'is', value: 'pro' }] } });

      expect(view.ticketData).toEqual({ tagIds: [TAG_VIP], customFields: [`${FIELD_PLAN}:is:pro`] });
    });

    it.each([['a:b'], ['is'], ['x:is:y']])('keeps a value with colons or named like an operator exactly as it was (%s)', async (value) => {
      await search({ actor: agent, client: CLIENT, scopes: SCOPES, filters: { product: 'BIL', fields: [{ key: 'plan', op: 'is', value }] } });

      const [clause] = asked[0]?.customFields ?? [];
      expect(customFieldFilterClauseOf(clause ?? '')).toEqual({ fieldId: FIELD_PLAN, op: 'is', value });
    });

    it('matches every tag of the catalog with the same name once normalized', async () => {
      catalog = { ...baseCatalog, tags: [...baseCatalog.tags, { id: TAG_VIP_TWIN, name: 'vip ', archived: true }] };

      await search({ actor: agent, client: CLIENT, scopes: SCOPES, filters: { product: 'BIL', tags: ['Vip'] } });

      expect(asked[0]?.tagIds).toEqual([TAG_VIP, TAG_VIP_TWIN]);
    });

    // ADR-0091 §1: letter case, surrounding blanks and the Unicode form of accents never make two tags. Should the catalog ever hold twins, a name matches
    // them all (never just the first, which would hide tickets), and naming both twins asks each id once.
    it('matches twins whose names differ only by the Unicode form of an accent, in both tag filters, each id once', async () => {
      const composed = 'Atenci\u00f3n';
      const decomposed = 'Atencio\u0301n';
      catalog = { ...baseCatalog, tags: [...baseCatalog.tags, { id: TAG_VIP, name: composed, archived: false }, { id: TAG_VIP_TWIN, name: ` ${decomposed.toUpperCase()}`, archived: false }] };

      await search({ actor: agent, client: CLIENT, scopes: SCOPES, filters: { product: 'BIL', tags: [decomposed, composed], companyTags: [composed.toLowerCase()] } });

      expect(asked[0]?.tagIds).toEqual([TAG_VIP, TAG_VIP_TWIN]);
      expect(asked[0]?.companyTagIds).toEqual([TAG_VIP, TAG_VIP_TWIN]);
    });

    it('filters through Slackbot, which has no scopes, with the two keys alone', async () => {
      await search({ actor: agent, client: 'slackbot', filters: { product: 'BIL', tags: ['VIP'] } });

      expect(asked[0]).toMatchObject({ tagIds: [TAG_VIP] });
    });

    it.each([
      ['a tag name the catalog does not have', { tags: ['VIP', 'Unknown'] }],
      ['a company tag name the catalog does not have', { companyTags: ['Unknown'] }],
      ['a key the catalog does not share', { fields: [{ key: 'secret', op: 'is' as const, value: 'x' }] }],
      ['a TEXT field, which never filters', { fields: [{ key: 'site', op: 'is' as const, value: 'Las Condes' }] }],
      ['an operator its type does not take', { fields: [{ key: 'plan', op: 'gte' as const, value: 'pro' }] }],
    ])('answers like a search with no matches, without asking the list, for %s', async (_, filters) => {
      const view = await search({ actor: agent, client: CLIENT, scopes: SCOPES, filters: { product: 'BIL', ...filters } });

      expect(view).toEqual({ tickets: [], productId: null, nextCursor: null });
      expect(asked).toEqual([]);
    });

    it.each([
      ['the client or the product does not have the ticket data on', ['conversation'] as McpContentKind[], SCOPES],
      ['the token lacks mcp:ticket-data', ['ticketData'] as McpContentKind[], ['mcp:tickets']],
    ])('answers like a search with no matches, reading no catalog, when %s', async (_, on, scopes) => {
      kinds = on;

      const view = await search({ actor: agent, client: CLIENT, scopes, filters: { product: 'BIL', tags: ['VIP'] } });

      expect(view).toEqual({ tickets: [], productId: null, nextCursor: null });
      expect(catalogsAsked).toEqual([]);
      expect(asked).toEqual([]);
    });

    it('answers like a search with no matches for a filter without the product, and for a product the agent has no role in', async () => {
      expect(await search({ actor: agent, client: CLIENT, scopes: SCOPES, filters: { tags: ['VIP'] } })).toEqual({ tickets: [], productId: null, nextCursor: null });
      expect(await search({ actor: agent, client: CLIENT, scopes: SCOPES, filters: { product: 'OTH', tags: ['VIP'] } })).toEqual({ tickets: [], productId: null, nextCursor: null });
      expect(kindsAsked).toEqual([]);
      expect(asked).toEqual([]);
    });

    it('answers like a search with no matches when the list refuses a value that is not of its field type, logging nothing of it', async () => {
      page = Err(new InvalidTicketQueryError('customField'));

      const view = await search({ actor: agent, client: CLIENT, scopes: SCOPES, filters: { product: 'BIL', fields: [{ key: 'due', op: 'gte', value: 'yesterday' }] } });

      expect(view).toEqual({ tickets: [], productId: null, nextCursor: null });
      expect(logger.errors).toEqual([]);
    });

    it('still answers an error for a refusal of the list that is not about the filters', async () => {
      page = Err(new CustomFieldFilterNeedsProductError());

      expect((await query.execute({ actor: agent, client: CLIENT, scopes: SCOPES, filters: { product: 'BIL', tags: ['VIP'] } })).isErr()).toBe(true);
    });

    it('reads neither the switches nor the catalog for a search without them', async () => {
      await search({ actor: agent, client: CLIENT, scopes: ['mcp:tickets'], filters: { product: 'BIL' } });

      expect(kindsAsked).toEqual([]);
      expect(catalogsAsked).toEqual([]);
      expect(asked).toHaveLength(1);
    });

    it('lists its filters to an agent whose client and one of whose products have the ticket data on', async () => {
      expect(await query.listsTicketDataFor({ actor: agent, client: CLIENT })).toBe(true);
      kinds = ['conversation'];
      expect(await query.listsTicketDataFor({ actor: agent, client: CLIENT })).toBe(false);
      kinds = ['ticketData'];
      expect(await query.listsTicketDataFor({ actor: customer, client: CLIENT })).toBe(false);
    });
  });
});
