import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { McpContentKind } from '../../../shared/kernel/mcp-content.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { TicketDataCatalog, TicketDataCatalogField } from '../../../ticketing/application/ports/ticket-data.reader.js';
import { McpTicketFields } from '../mcp-ticket-fields.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const OTHER = '00000000-0000-7000-8000-0000000000b2';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const service = { type: 'SERVICE', tenantId: TEST_TENANT_ID, apiKeyId: 'k', productId: PRODUCT, scopes: [] } as unknown as ActorRef;
const SCOPES = ['mcp:tickets', 'mcp:ticket-data'];

const aField = (n: number, change: Partial<TicketDataCatalogField> = {}): TicketDataCatalogField => ({ fieldId: `f${n}`, key: `k${n}`, label: `Field ${n}`, type: 'NUMBER', archived: false, ...change });
const options = (count: number, prefix = 'o') => Array.from({ length: count }, (_, n) => ({ value: `${prefix}${n}`, label: `Option ${n}` }));

const catalog: TicketDataCatalog = {
  tags: [
    { id: 't1', name: 'VIP', archived: false },
    { id: 't2', name: 'Old', archived: true },
    { id: 't3', name: 'Churn risk', archived: false },
  ],
  fields: [
    aField(1, { key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'pro', label: 'Pro' }] }),
    aField(2, { key: 'site', label: 'Site', type: 'TEXT' }),
    aField(3, { key: 'gone', archived: true }),
    aField(4, { key: 'project', label: 'Project', type: 'MULTI_SELECT' }),
    aField(5, { key: 'urgent', label: 'Urgent', type: 'CHECKBOX' }),
    aField(6, { key: 'due', label: 'Due', type: 'DATE' }),
  ],
};

function world(kinds: readonly McpContentKind[], read: TicketDataCatalog = catalog) {
  const kindsAsked: { client: McpClientId; productId: string | null }[] = [];
  const catalogsAsked: string[] = [];
  const access = {
    kindsFor: (client: McpClientId, productId: string | null) => (kindsAsked.push({ client, productId }), Promise.resolve(kinds)),
    kindsInAnyOf: (_client: McpClientId, productIds: readonly string[]) => Promise.resolve(productIds.length > 0 ? kinds : []),
  };
  const fields = new McpTicketFields({
    products: { idOfPrefix: (prefix) => Promise.resolve(prefix === 'BIL' ? Some(PRODUCT) : prefix === 'OTH' ? Some(OTHER) : None) },
    data: { catalogOf: (productId) => (catalogsAsked.push(productId), Promise.resolve(read)) },
    access,
  });
  return { fields, kindsAsked, catalogsAsked };
}

/** ADR-0104 §5, `list_ticket_fields`: the valid values of the ticket data filters of one product, only with the two keys and, through OAuth, its scope. */
describe('McpTicketFields', () => {
  it('answers the active tags and the active shared fields, each with the operators it takes and the options of a STATIC one', async () => {
    const { fields, kindsAsked } = world(['ticketData']);

    const read = await fields.execute({ actor: agent, client: 'claude', scopes: SCOPES, product: 'BIL' });

    expect(kindsAsked).toEqual([{ client: 'claude', productId: PRODUCT }]);
    expect(read.isSome() && read.unwrap()).toEqual({
      productId: PRODUCT,
      tags: ['VIP', 'Churn risk'],
      moreTags: 0,
      fields: [
        { key: 'plan', label: 'Plan', type: 'SELECT', operators: ['is'], options: [{ value: 'pro', label: 'Pro' }], moreOptions: 0 },
        { key: 'site', label: 'Site', type: 'TEXT', operators: [], options: [], moreOptions: 0 },
        { key: 'project', label: 'Project', type: 'MULTI_SELECT', operators: ['includes'], options: [], moreOptions: 0 },
        { key: 'urgent', label: 'Urgent', type: 'CHECKBOX', operators: ['is'], options: [], moreOptions: 0 },
        { key: 'due', label: 'Due', type: 'DATE', operators: ['gte', 'lte'], options: [], moreOptions: 0 },
      ],
    });
  });

  it('never lists a FILE field: it is not a filter of search_tickets (ADR-0143 §11)', async () => {
    const withFile: TicketDataCatalog = { tags: [], fields: [aField(1, { key: 'plan', label: 'Plan', type: 'TEXT' }), aField(2, { key: 'photo', label: 'Photo', type: 'FILE' })] };
    const read = await world(['ticketData'], withFile).fields.execute({ actor: agent, client: 'claude', scopes: SCOPES, product: 'BIL' });
    expect(read.isSome() && read.unwrap().fields.map((field) => field.key)).toEqual(['plan']);
  });

  it('answers through Slackbot, which has no scopes, with the two keys alone', async () => {
    expect((await world(['ticketData']).fields.execute({ actor: agent, client: 'slackbot', product: 'BIL' })).isSome()).toBe(true);
  });

  it.each([
    ['a prefix nobody has', 'ZZZ', ['ticketData'], SCOPES],
    ['a product the agent has no role in', 'OTH', ['ticketData'], SCOPES],
    ['a client or a product without the ticket data', 'BIL', ['conversation', 'internalNotes', 'escalationDialogue'], SCOPES],
    ['a token without mcp:ticket-data', 'BIL', ['ticketData'], ['mcp:tickets', 'mcp:conversation']],
  ])('answers nothing, and reads no catalog, for %s', async (_, product, kinds, scopes) => {
    const { fields, catalogsAsked } = world(kinds as McpContentKind[]);

    expect((await fields.execute({ actor: agent, client: 'claude', scopes, product })).isNone()).toBe(true);
    expect(catalogsAsked).toEqual([]);
  });

  it('checks the keys only after the policy: a product the agent has no role in never reads its switches', async () => {
    const { fields, kindsAsked } = world(['ticketData']);

    await fields.execute({ actor: agent, client: 'claude', scopes: SCOPES, product: 'OTH' });
    await fields.execute({ actor: service, client: 'claude', scopes: SCOPES, product: 'BIL' });

    expect(kindsAsked).toEqual([]);
  });

  it('answers at most 100 tags and 20 fields, cuts labels at 60 characters, and at most 50 options of a field and 200 in all', async () => {
    const many: TicketDataCatalog = {
      tags: [{ id: 'long', name: '😀'.repeat(61), archived: false }, ...Array.from({ length: 104 }, (_, n) => ({ id: `t${n}`, name: `Tag ${n}`, archived: false }))],
      fields: Array.from({ length: 6 }, (_, n) => aField(n, { type: 'SELECT', label: n === 0 ? '😀'.repeat(61) : `F${n}`, options: n === 0 ? [{ value: 'x', label: '😀'.repeat(61) }, ...options(59)] : options(50, `f${n}-`) })),
    };
    const { fields } = world(['ticketData'], many);

    const read = (await fields.execute({ actor: agent, client: 'claude', scopes: SCOPES, product: 'BIL' })).unwrap();

    expect(read.tags).toHaveLength(100);
    expect(read.tags[0]).toBe('😀'.repeat(60));
    expect(read.moreTags).toBe(5);
    expect(read.fields[0]?.label).toBe('😀'.repeat(60));
    expect(read.fields[0]?.options).toHaveLength(50);
    expect(read.fields[0]?.options[0]).toEqual({ value: 'x', label: '😀'.repeat(60) });
    expect(read.fields[0]?.moreOptions).toBe(10);
    expect(read.fields.map((field) => field.options.length)).toEqual([50, 50, 50, 50, 0, 0]);
    expect(read.fields.map((field) => field.moreOptions)).toEqual([10, 0, 0, 0, 50, 50]);
  });

  describe('its listing in tools/list', () => {
    it('lists it when the client may receive the ticket data and one of the agent products turned it on', async () => {
      expect(await world(['ticketData']).fields.listedFor({ actor: agent, client: 'claude' })).toBe(true);
      expect(await world(['conversation']).fields.listedFor({ actor: agent, client: 'claude' })).toBe(false);
      expect(await world(['ticketData']).fields.listedFor({ actor: service, client: 'claude' })).toBe(false);
    });
  });
});
