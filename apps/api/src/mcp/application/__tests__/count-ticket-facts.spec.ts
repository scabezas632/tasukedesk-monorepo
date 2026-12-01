import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { InMemoryTicketFactsReader } from '../../../../test/in-memory/in-memory-ticket-facts.reader.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { McpContentKind } from '../../../shared/kernel/mcp-content.js';
import type { CountTicketsError, CountTicketsQuery, TicketCounts } from '../../../ticketing/application/count-tickets.js';
import type { TicketDataCatalog } from '../../../ticketing/application/ports/ticket-data.reader.js';
import { CustomFieldFilterNeedsProductError, InvalidTicketQueryError, TicketListNotAllowedError } from '../../../ticketing/domain/ticketing.errors.js';
import { CountTicketFacts } from '../count-ticket-facts.js';
import type { TicketCountFilters, TicketCountView } from '../count-ticket-facts.js';
import { isArgumentRefusal } from '../search-ticket-facts.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000b2';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const ANA = '00000000-0000-7000-8000-0000000000a2';
const COMPANY = '00000000-0000-7000-8000-0000000000f1';
const CONTACT = '00000000-0000-7000-8000-0000000000c1';
const STATUS_OPEN = '00000000-0000-7000-8000-0000000000e1';
const STATUS_GONE = '00000000-0000-7000-8000-0000000000e2';
const TOPIC = '00000000-0000-7000-8000-0000000000d1';
const TAG_VIP = '00000000-0000-7000-8000-00000000aa01';
const FIELD_PLAN = '00000000-0000-7000-8000-00000000ff01';
const EMAIL = 'jane@acme.example.com';
const CLIENT: McpClientId = 'claude';
const SCOPES = ['mcp:tickets', 'mcp:ticket-data'];

const catalog: TicketDataCatalog = {
  tags: [{ id: TAG_VIP, name: 'VIP', archived: false }],
  fields: [{ fieldId: FIELD_PLAN, key: 'plan', label: 'Plan', type: 'SELECT', archived: false, options: [{ value: 'pro', label: 'Pro' }] }],
};
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000c9', productId: PRODUCT, companyScope: false };
const NOBODY = '00000000-0000-7000-8000-000000000000';

const total = (count: number, capped = false) => ({ count, capped });

/** ADR-0128 §3, §4: `count_tickets` is the ticketing `CountTickets` as the agent who asks, with closed filters, answering counts with readable labels and no ticket data. */
describe('CountTicketFacts', () => {
  let facts: InMemoryTicketFactsReader;
  let answer: Result<TicketCounts, CountTicketsError>;
  let asked: CountTicketsQuery[];
  let prefixes: Record<string, string>;
  let companies: Record<string, string>;
  let contacts: Record<string, string>;
  let zones: Record<string, string>;
  let kinds: readonly McpContentKind[];
  let catalogsAsked: string[];
  let query: CountTicketFacts;
  let logger: FakeAppLogger;
  const count = async (q: { actor?: ActorRef; scopes?: readonly string[]; filters?: TicketCountFilters } = {}): Promise<TicketCountView> =>
    expectOk(await query.execute({ actor: q.actor ?? agent, client: CLIENT, ...(q.scopes === undefined ? {} : { scopes: q.scopes }), filters: q.filters ?? {} }));

  beforeEach(() => {
    facts = new InMemoryTicketFactsReader();
    answer = Ok({ total: { count: 3, capped: false }, timeZone: 'UTC' });
    asked = [];
    prefixes = { BIL: PRODUCT, OTH: OTHER_PRODUCT };
    companies = { [COMPANY]: COMPANY, 'Acme SpA': COMPANY };
    contacts = { [EMAIL]: CONTACT };
    zones = { [AGENT]: 'America/Santiago' };
    kinds = ['ticketData'];
    catalogsAsked = [];
    logger = new FakeAppLogger();
    query = new CountTicketFacts({
      counts: { execute: (q) => (asked.push(q), Promise.resolve(answer)) },
      facts,
      agents: { timeZoneOf: (id: string): Promise<Option<string>> => Promise.resolve(id in zones ? Some(zones[id] as string) : None) },
      products: { idOfPrefix: (prefix: string): Promise<Option<string>> => Promise.resolve(prefix in prefixes ? Some(prefixes[prefix] as string) : None) },
      companies: { idOf: (idOrName: string): Promise<Option<string>> => Promise.resolve(idOrName in companies ? Some(companies[idOrName] as string) : None) },
      contacts: { idOfEmail: (email: string): Promise<Option<string>> => Promise.resolve(email in contacts ? Some(contacts[email] as string) : None) },
      access: {
        kindsFor: () => Promise.resolve(kinds),
        kindsInAnyOf: () => Promise.resolve(kinds),
        productsAllowing: () => Promise.resolve([]),
      },
      data: { catalogOf: (productId) => (catalogsAsked.push(productId), Promise.resolve(catalog)) },
      logger,
    });
  });

  it('asks the count as the agent, with the filters translated, the agent\'s own time zone and no group when none is asked', async () => {
    const view = await count({
      filters: { product: 'BIL', statusCategories: ['OPEN'], assignedToMe: true, priorities: ['URGENT'], breached: true, slaAtRisk: true, company: 'Acme SpA', contactEmail: EMAIL },
    });

    expect(asked).toEqual([
      { actor: agent, timeZone: 'America/Santiago', productId: PRODUCT, statusCategories: ['OPEN'], assignees: ['me'], priorities: ['URGENT'], breached: true, slaAtRisk: true, companyId: COMPANY, contactId: CONTACT },
    ]);
    expect(view).toEqual({ total: total(3), timeZone: 'UTC', productId: PRODUCT });
  });

  it('asks the date ranges and the group as typed, and answers the zone the periods were cut in', async () => {
    const ranges = { createdFrom: '2026-11-01T03:00:00Z', createdTo: '2026-12-01T03:00:00Z', solvedFrom: '2026-11-15T03:00:00Z', solvedTo: '2026-11-20T03:00:00Z' };
    answer = Ok({ total: total(0), groups: [], timeZone: 'America/Santiago' });

    const view = await count({ filters: { groupBy: 'createdWeek', ...ranges } });

    expect(asked).toEqual([{ actor: agent, timeZone: 'America/Santiago', groupBy: 'createdWeek', ...ranges }]);
    expect(view.timeZone).toBe('America/Santiago');
  });

  it('cuts the periods in UTC for an agent who chose no time zone', async () => {
    zones = {};
    await count();
    expect(asked[0]?.timeZone).toBe('UTC');
  });

  describe('the labels of the groups', () => {
    it('labels a category or a priority with its word, and a period with its start', async () => {
      answer = Ok({
        total: total(5),
        groups: [
          { key: 'OPEN', productId: null, ...total(3) },
          { key: 'NEW', productId: null, ...total(2) },
        ],
        timeZone: 'UTC',
      });
      expect((await count({ filters: { groupBy: 'statusCategory' } })).groups).toEqual([
        { label: 'OPEN', ...total(3) },
        { label: 'NEW', ...total(2) },
      ]);
      answer = Ok({
        total: total(1),
        groups: [{ key: '2026-11-02', productId: null, start: new Date('2026-11-02T03:00:00Z'), ...total(1) }],
        timeZone: 'America/Santiago',
      });
      expect((await count({ filters: { groupBy: 'createdWeek', createdFrom: 'x', createdTo: 'y' } })).groups).toEqual([{ label: '2026-11-02', start: new Date('2026-11-02T03:00:00Z'), ...total(1) }]);
    });

    it('labels a product with its ticket prefix and name', async () => {
      facts.putLabels({ products: { [PRODUCT]: { prefix: 'BIL', name: 'Billing' } } });
      answer = Ok({
        total: total(4),
        groups: [
          { key: PRODUCT, productId: null, ...total(3) },
          { key: OTHER_PRODUCT, productId: null, ...total(1) },
        ],
        timeZone: 'UTC',
      });
      expect((await count({ filters: { groupBy: 'product' } })).groups).toEqual([
        { label: 'BIL - Billing', ...total(3) },
        { label: null, ...total(1) }, // a product that cannot be found
      ]);
    });

    it('labels a status and a topic with their name and the product that holds them, null when it cannot be found or there is none', async () => {
      facts.putLabels({ products: { [PRODUCT]: { prefix: 'BIL', name: 'Billing' } }, statuses: { [STATUS_OPEN]: 'Abierto' }, topics: { [TOPIC]: 'Facturas' } });
      answer = Ok({
        total: total(6),
        groups: [
          { key: STATUS_OPEN, productId: PRODUCT, ...total(4) },
          { key: STATUS_GONE, productId: PRODUCT, ...total(2) },
        ],
        timeZone: 'UTC',
      });
      expect((await count({ filters: { groupBy: 'status' } })).groups).toEqual([
        { label: 'Abierto', product: 'BIL - Billing', ...total(4) },
        { label: null, product: 'BIL - Billing', ...total(2) },
      ]);
      answer = Ok({
        total: total(5),
        groups: [
          { key: TOPIC, productId: PRODUCT, ...total(3) },
          { key: null, productId: PRODUCT, ...total(2) },
        ],
        timeZone: 'UTC',
      });
      expect((await count({ filters: { groupBy: 'topic' } })).groups).toEqual([
        { label: 'Facturas', product: 'BIL - Billing', ...total(3) },
        { label: null, product: 'BIL - Billing', ...total(2) },
      ]);
    });

    it('labels an assignee with the display name, never the e-mail, and nobody with null', async () => {
      facts.putLabels({ agents: { [ANA]: 'Ana Agente' } });
      answer = Ok({
        total: total(5),
        groups: [
          { key: ANA, productId: null, ...total(3) },
          { key: AGENT, productId: null, ...total(1) },
          { key: null, productId: null, ...total(1) },
        ],
        timeZone: 'UTC',
      });
      const view = await count({ filters: { groupBy: 'assignee' } });
      expect(view.groups).toEqual([
        { label: 'Ana Agente', ...total(3) },
        { label: null, ...total(1) },
        { label: null, ...total(1) },
      ]);
      expect(JSON.stringify(view)).not.toMatch(/@/u);
    });
  });

  // ADR-0121 §6, ADR-0104 §6: a name nobody has answers exactly like a count with no matches; nothing says who or what exists.
  describe('a count with no matches', () => {
    const empty = { total: total(0), timeZone: 'America/Santiago' }; // the agent's own zone, like any other answer

    it.each([
      ['a prefix that names no product', { product: 'XXX' }],
      ['a product the agent has no role in', { product: 'OTH' }],
    ])('answers like one for %s, without asking the count', async (_, filters) => {
      expect(await count({ filters })).toEqual({ ...empty, productId: null });
      expect(asked).toEqual([]);
    });

    it.each([
      ['a company nobody has', { company: 'Nobody Inc' }],
      ['an e-mail nobody has', { contactEmail: 'nobody@acme.example.com' }],
    ])('asks a count that matches nothing for %s, so that every group and period has its usual shape', async (_, filters) => {
      answer = Ok({ total: total(0), groups: [], timeZone: 'America/Santiago' });
      const view = await count({ filters: { groupBy: 'priority', ...filters } });
      expect(asked).toEqual([{ actor: agent, timeZone: 'America/Santiago', groupBy: 'priority', companyId: NOBODY }]);
      expect(view).toEqual({ total: total(0), groups: [], timeZone: 'America/Santiago', productId: null });
      expect(JSON.stringify([asked, view, logger.errors])).not.toMatch(/nobody@|Nobody Inc/u);
    });

    it('answers nothing for a caller that is not an agent, asking nobody', async () => {
      expect(await count({ actor: customer })).toEqual({ ...empty, timeZone: 'UTC', productId: null });
      expect(asked).toEqual([]);
    });

    it('answers like one when the count refuses the actor or its scope', async () => {
      answer = Err(new TicketListNotAllowedError());
      expect(await count()).toEqual({ ...empty, productId: null });
    });
  });

  /** ADR-0104 §6: tags and custom fields as exact filters, within one product, resolved against its catalog, with the same keys and scope as `search_tickets`. */
  describe('the ticket data filters', () => {
    const filters: TicketCountFilters = { product: 'BIL', tags: ['VIP'], fields: [{ key: 'plan', op: 'is', value: 'pro' }] };

    it('resolves the names and keys to the ids and clauses of the panel list, and keeps them for the link', async () => {
      const view = await count({ scopes: SCOPES, filters });
      expect(asked[0]).toMatchObject({ productId: PRODUCT, tagIds: [TAG_VIP], customFields: [`${FIELD_PLAN}:is:pro`] });
      expect(view.ticketData).toEqual({ tagIds: [TAG_VIP], customFields: [`${FIELD_PLAN}:is:pro`] });
      expect(catalogsAsked).toEqual([PRODUCT]);
    });

    it('filters through Slackbot, which has no scopes, with the two keys alone', async () => {
      await count({ filters });
      expect(asked[0]).toMatchObject({ tagIds: [TAG_VIP] });
    });

    it.each([
      ['the client or the product does not have the ticket data on', ['conversation'] as McpContentKind[], SCOPES],
      ['the token lacks mcp:ticket-data', ['ticketData'] as McpContentKind[], ['mcp:tickets']],
    ])('answers like a count with no matches, reading no catalog, when %s', async (_, on, scopes) => {
      kinds = on;
      const view = await count({ scopes, filters });
      expect(view).toEqual({ total: total(0), timeZone: 'America/Santiago', productId: null });
      expect(catalogsAsked).toEqual([]);
    });

    it('answers like one for a tag or a field the catalog does not have', async () => {
      expect(await count({ scopes: SCOPES, filters: { product: 'BIL', tags: ['Nope'] } })).toEqual({ total: total(0), timeZone: 'America/Santiago', productId: null });
      expect(await count({ scopes: SCOPES, filters: { product: 'BIL', fields: [{ key: 'plan', op: 'gte', value: '1' }] } })).toEqual({ total: total(0), timeZone: 'America/Santiago', productId: null });
    });
  });

  describe('what the count refuses', () => {
    it.each(['createdFrom', 'createdTo', 'solvedFrom', 'solvedTo'] as const)('returns a %s the count refuses as an argument error, logging nothing: the assistant\'s mistake', async (field) => {
      answer = Err(new InvalidTicketQueryError(field));

      const refused = expectErr(await query.execute({ actor: agent, client: CLIENT, filters: { groupBy: 'createdWeek' } }), InvalidTicketQueryError);

      expect(isArgumentRefusal(refused)).toBe(true);
      expect([...logger.errors, ...logger.warnings]).toEqual([]);
    });

    it('logs any other refusal by its name only, and returns it', async () => {
      answer = Err(new CustomFieldFilterNeedsProductError());
      const refused = expectErr(await query.execute({ actor: agent, client: CLIENT, filters: { company: 'Acme SpA', contactEmail: EMAIL } }), CustomFieldFilterNeedsProductError);
      expect(isArgumentRefusal(refused)).toBe(false);
      expect(logger.errors).toHaveLength(1);
      expect(JSON.stringify(logger.errors)).toContain('CustomFieldFilterNeedsProductError');
      expect(JSON.stringify(logger.errors)).not.toMatch(/acme|@/iu);
    });
  });
});
