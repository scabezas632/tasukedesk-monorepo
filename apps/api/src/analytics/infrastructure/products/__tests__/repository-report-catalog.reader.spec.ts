import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { CustomFieldCatalog } from '../../../../products/domain/custom-field-catalog.js';
import type { AddCustomFieldInput, AdoptableCustomFieldDefinition } from '../../../../products/domain/custom-field-catalog.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { ReportNamedDimension } from '../../../application/ports/report-catalog.reader.js';
import { oneProduct, severalProducts } from '../../../application/reported-products.js';
import { RepositoryReportCatalogReader } from '../repository-report-catalog.reader.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const [ONE, TWO] = ['00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002'];
const SHARED = '00000000-0000-7000-8000-0000000000f1';
const [GROUP, ALIAS] = ['00000000-0000-7000-8000-0000000000b1', '00000000-0000-7000-8000-0000000000b2'];

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const options = [{ value: 'pro', label: 'Professional' }];

function world() {
  const fields = expectOk(CustomFieldCatalog.open(PRODUCT));
  const shared: AdoptableCustomFieldDefinition = { id: SHARED, key: 'region', label: 'Region', help: null, type: 'SELECT', fill: 'MANUAL', source: 'STATIC', trust: null, options: [{ value: 'n', label: 'North' }], archived: false };
  const names = (kind: string) => (ids: readonly string[]) => Promise.resolve(new Map(ids.filter((one) => one === ONE).map((one) => [one, kind])));
  const ofProduct = (kind: string) => (productId: string) => Promise.resolve(productId === PRODUCT ? new Map([[ONE, kind]]) : new Map<string, string>());
  const reader = new RepositoryReportCatalogReader({
    statuses: { namesOf: ofProduct('status') },
    catalog: { topicNamesOf: ofProduct('topic'), tagNamesOf: ofProduct('tag') },
    agents: { displayNamesOf: names('agent') },
    companies: { namesOf: names('company') },
    teams: { teamsOf: (ids) => Promise.resolve(new Map(ids.filter((one) => one === ONE).map((one) => [one, { name: 'team', productId: ONE }]))) },
    products: { namesOf: names('product') },
    fields: { findByProduct: (productId) => Promise.resolve(productId === PRODUCT ? Some(fields) : None) },
    organization: { currentDefinitions: () => Promise.resolve([shared]) },
    groups: { findAll: () => Promise.resolve([{ id: GROUP, name: 'Suite', aliases: [{ id: ALIAS, productId: PRODUCT, topicId: ONE, label: 'Billing' }] }]) },
  });
  const add = (input: Partial<AddCustomFieldInput> & Pick<AddCustomFieldInput, 'key' | 'type'>) => expectOk(fields.addField({ label: `Label ${input.key}`, ...input }, ctx));
  return { reader, fields, shared, add };
}

describe('RepositoryReportCatalogReader (ADR-0192 §3)', () => {
  it.each<[ReportNamedDimension, string]>([
    ['STATUS', 'status'],
    ['TOPIC', 'topic'],
    ['TAG', 'tag'],
    ['ASSIGNEE', 'agent'],
    ['COMPANY', 'company'],
    ['TEAM', 'team'],
    ['PRODUCT', 'product'],
  ])('names what is grouped by %s, and leaves out what does not exist', async (by, name) => {
    expect(await world().reader.namesOf(oneProduct(PRODUCT), by, [ONE, TWO])).toEqual(new Map([[ONE, name]]));
  });

  it.each([['one product', oneProduct(PRODUCT)], ['several', severalProducts([ONE, PRODUCT])]])('names a group, and an alias with its group, over %s', async (_, products) => {
    const { reader } = world();
    expect(await reader.namesOf(products, 'PRODUCT_GROUP', [GROUP, ONE])).toEqual(new Map([[GROUP, 'Suite']]));
    expect(await reader.namesOf(products, 'ALIAS', [ALIAS, GROUP])).toEqual(new Map([[ALIAS, 'Billing · Suite']]));
  });

  it('answers a field of a list with its options, an archived one included', async () => {
    const { reader, fields, add } = world();
    const id = add({ key: 'plan', type: 'SELECT', options });
    const expected = { name: 'Label plan', type: 'SELECT', options: new Map([['pro', 'Professional']]) };
    expect(expectSome(await reader.fieldOf(oneProduct(PRODUCT), id))).toEqual(expected);
    expectOk(fields.archiveField(id, ctx));
    expect(expectSome(await reader.fieldOf(oneProduct(PRODUCT), id))).toEqual(expected);
  });

  it('says that the options of a list only the product knows are not known', async () => {
    const { reader, add } = world();
    const id = add({ key: 'project', type: 'SELECT', source: 'HOST' });
    expect(expectSome(await reader.fieldOf(oneProduct(PRODUCT), id))).toEqual({ name: 'Label project', type: 'SELECT', options: null });
  });

  it('answers a checkbox without options, and a field of the organization with the ones it has', async () => {
    const { reader, fields, shared, add } = world();
    expect(expectSome(await reader.fieldOf(oneProduct(PRODUCT), add({ key: 'urgent', type: 'CHECKBOX' })))).toEqual({ name: 'Label urgent', type: 'CHECKBOX', options: new Map() });
    expectOk(fields.adoptOrganizationField(shared, { defaultRule: 'OPTIONAL' }, ctx));
    expect(expectSome(await reader.fieldOf(oneProduct(PRODUCT), SHARED))).toEqual({ name: 'Region', type: 'SELECT', options: new Map([['n', 'North']]) });
  });

  it.each(['TEXT', 'NUMBER', 'DATE', 'FILE'] as const)('answers none for a %s: what a person writes never groups a report', async (type) => {
    const { reader, add } = world();
    const id = add({ key: 'free', type, ...(type === 'FILE' ? { maxFiles: 1 } : {}) });
    expect((await reader.fieldOf(oneProduct(PRODUCT), id)).isNone()).toBe(true);
  });

  it('answers none for a field the product does not have, or a product without fields', async () => {
    const { reader } = world();
    expect((await reader.fieldOf(oneProduct(PRODUCT), SHARED)).isNone()).toBe(true);
    expect((await reader.fieldOf(oneProduct(ONE), SHARED)).isNone()).toBe(true);
  });
});

describe('over several products (§8)', () => {
  const both = severalProducts([ONE, PRODUCT]);

  it('names a product of the list, and leaves out one that is not in it', async () => {
    const { reader } = world();
    expect(await reader.namesOf(both, 'OWN_PRODUCT', [ONE, TWO])).toEqual(new Map([[ONE, 'product']]));
    expect(await reader.namesOf(severalProducts([PRODUCT, TWO]), 'OWN_PRODUCT', [ONE])).toEqual(new Map());
  });

  it('names a team with its product: two of them may have one called the same', async () => {
    expect(await world().reader.namesOf(both, 'TEAM', [ONE, TWO])).toEqual(new Map([[ONE, 'team (product)']]));
  });

  it.each<[ReportNamedDimension, string]>([['COMPANY', 'company'], ['PRODUCT', 'product']])('names what is grouped by %s as in one product', async (by, name) => {
    expect(await world().reader.namesOf(both, by, [ONE, TWO])).toEqual(new Map([[ONE, name]]));
  });

  it('answers a field of the organization, whether or not each product has it, and never one of a product', async () => {
    const { reader, add } = world();
    expect(expectSome(await reader.fieldOf(both, SHARED))).toEqual({ name: 'Region', type: 'SELECT', options: new Map([['n', 'North']]) });
    expect((await reader.fieldOf(both, add({ key: 'plan', type: 'SELECT', options }))).isNone()).toBe(true);
  });
});

function expectSome<T>(option: { isSome(): boolean; unwrap(): T }): T {
  expect(option.isSome()).toBe(true);
  return option.unwrap();
}
