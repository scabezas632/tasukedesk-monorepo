import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-custom-field-catalog.repository.js';
import { InMemoryOrganizationCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-organization-custom-field-catalog.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { CustomFieldCatalog } from '../../domain/custom-field-catalog.js';
import { CustomFieldArchivedError, CustomFieldNotFoundError, CustomFieldSharedWithOrganizationError } from '../../domain/custom-field.errors.js';
import { MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS, OrganizationCustomFieldCatalog } from '../../domain/organization-custom-field-catalog.js';
import { OrganizationCustomFieldKeyTakenError, OrganizationCustomFieldLimitReachedError } from '../../domain/organization-custom-field.errors.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { OrganizationCustomFieldPolicy } from '../organization-custom-field-administration.js';
import { PromoteCustomFieldToOrganization } from '../organization-custom-field-promotion.js';
import { TOPIC_TREE_ATTEMPTS } from '../retry-on-tree-conflict.js';

const AGENT_ID = '00000000-0000-7000-8000-00000000ad03';
const agent = (tenantAdmin: boolean, memberships: { productId: string; role: 'PRODUCT_ADMIN' | 'AGENT' }[] = []): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT_ID, tenantAdmin, memberships, teamIds: [] });
const tenantAdmin = agent(true);
const PLAN = { key: 'plan', label: 'Plan', help: 'Lo contratado', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }] } as const;

describe('promoting a product custom field to the organization (ADR-0120 §5, §6)', () => {
  let products: InMemoryProductRepository;
  let catalogs: InMemoryCustomFieldCatalogRepository;
  let organizations: InMemoryOrganizationCustomFieldCatalogRepository;
  let trees: InMemoryTopicTreeRepository;
  let ctx: DomainContext;
  let promote: PromoteCustomFieldToOrganization;
  let productId: string;
  let plan: string;
  let contract: string;

  const stored = async () => (await catalogs.findByProduct(productId)).unwrap();
  const organizationFields = async () => organizations.currentDefinitions();
  const nothingWritten = (): void => {
    expect(organizations.outbox).toEqual([]);
    expect(catalogs.outbox).toEqual([]);
  };

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    catalogs = new InMemoryCustomFieldCatalogRepository();
    organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    trees = new InMemoryTopicTreeRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    promote = new PromoteCustomFieldToOrganization(organizations, products, catalogs, trees, new OrganizationCustomFieldPolicy(), new InMemoryUnitOfWork(), contexts);
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
    expectOk(await products.save(product));
    productId = product.id;
    const catalog = expectOk(CustomFieldCatalog.open(productId));
    plan = expectOk(catalog.addField({ ...PLAN, defaultRule: 'HIDDEN', sharedWithIntegrations: true }, ctx));
    contract = expectOk(catalog.addField({ key: 'contract', label: 'Contrato', type: 'TEXT', condition: { fieldId: plan, values: ['enterprise'], raiseTo: 'REQUIRED' } }, ctx));
    expectOk(await catalogs.save(catalog));
    catalogs.outbox.length = 0;
  });

  it('creates the organization field with the same id and options and turns the product entry into an adopted one, in one write of each catalog', async () => {
    const tree = expectOk(TopicTree.plant(productId));
    const topic = expectOk(tree.addTopic({ name: 'Incidencia', parentTopicId: null }, ctx));
    expectOk(tree.setFieldRule(topic, plan, 'REQUIRED', ctx));
    expectOk(await trees.save(tree));

    expect(expectOk(await promote.execute({ actor: tenantAdmin, productId, fieldId: plan.toUpperCase() }))).toEqual({ fieldId: plan });

    expect(await organizationFields()).toEqual([{ id: plan, key: 'plan', label: 'Plan', help: 'Lo contratado', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', trust: null, options: PLAN.options, archived: false }]);
    const catalog = await stored();
    expect(catalog.version).toBe(2);
    expect(catalog.field(plan, await organizationFields())).toMatchObject({ scope: 'ORGANIZATION', label: 'Plan', defaultRule: 'HIDDEN', sharedWithIntegrations: true, archived: false });
    expect(catalog.field(contract, await organizationFields())?.condition).toEqual({ fieldId: plan, values: ['enterprise'], raiseTo: 'REQUIRED' });
    expect((await trees.findByProduct(productId)).unwrap().toSnapshot().topics[0]?.fieldRules).toEqual([{ fieldId: plan, rule: 'REQUIRED' }]);
    expect(organizations.outbox.map((e) => [e.type, e.payload])).toEqual([['products.organization-custom-field-promoted', { fieldId: plan, key: 'plan', productId }]]);
    expect(catalogs.outbox).toEqual([]);
  });

  it.each<[string, ActorRef]>([
    ['a PRODUCT_ADMIN of the product', agent(false, [{ productId: '00000000-0000-7000-8000-0000000000aa', role: 'PRODUCT_ADMIN' }])],
    ['a contact', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-00000000c001', companyScope: false, productId: '00000000-0000-7000-8000-0000000000aa' }],
  ])('refuses %s, writing nothing', async (_, actor) => {
    expectErr(await promote.execute({ actor, productId, fieldId: plan }), ProductAdministrationNotAllowedError);
    expectErr(await promote.execute({ actor: agent(false, [{ productId, role: 'PRODUCT_ADMIN' }]), productId, fieldId: plan }), ProductAdministrationNotAllowedError);
    nothingWritten();
  });

  it('answers a product or a field it does not have as not found', async () => {
    expectErr(await promote.execute({ actor: tenantAdmin, productId: '00000000-0000-7000-8000-0000000000ee', fieldId: plan }), ProductNotFoundError);
    expectErr(await promote.execute({ actor: tenantAdmin, productId: 'nope', fieldId: plan }), ProductNotFoundError);
    expectErr(await promote.execute({ actor: tenantAdmin, productId, fieldId: '00000000-0000-7000-8000-0000000000ff' }), CustomFieldNotFoundError);
    expectErr(await promote.execute({ actor: tenantAdmin, productId, fieldId: 'nope' }), CustomFieldNotFoundError);
    nothingWritten();
  });

  it('refuses an archived field and one already adopted from the organization', async () => {
    const catalog = await stored();
    expectOk(catalog.archiveField(contract, ctx));
    expectOk(await catalogs.save(catalog));
    catalogs.outbox.length = 0;
    expectErr(await promote.execute({ actor: tenantAdmin, productId, fieldId: contract }), CustomFieldArchivedError);
    nothingWritten();
    expectOk(await promote.execute({ actor: tenantAdmin, productId, fieldId: plan }));
    organizations.outbox.length = 0;
    expectErr(await promote.execute({ actor: tenantAdmin, productId, fieldId: plan }), CustomFieldSharedWithOrganizationError);
    nothingWritten();
  });

  it('refuses a key the organization has, archived included, and an organization at its limit, leaving the product catalog as it was', async () => {
    const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const taken = expectOk(organization.addField({ ...PLAN, key: 'Plan' }, ctx));
    expectOk(organization.archiveField(taken, ctx));
    expectOk(await organizations.save(organization));
    organizations.outbox.length = 0;
    expectErr(await promote.execute({ actor: tenantAdmin, productId, fieldId: plan }), OrganizationCustomFieldKeyTakenError);

    const full = (await organizations.findByTenant(TEST_TENANT_ID)).unwrap();
    for (let i = 0; i < MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS; i += 1) expectOk(full.addField({ key: `f${i}`, label: `F${i}`, type: 'TEXT' }, ctx));
    expectOk(await organizations.save(full));
    organizations.outbox.length = 0;
    expectErr(await promote.execute({ actor: tenantAdmin, productId, fieldId: contract }), OrganizationCustomFieldLimitReachedError);

    nothingWritten();
    expect((await stored()).version).toBe(1);
    expect((await stored()).field(plan)?.scope).toBeUndefined();
  });

  it('retries a conflict on the organization catalog with another admin and answers it after the last attempt, writing nothing then', async () => {
    const save = organizations.save.bind(organizations);
    let attempts = 0;
    let failures = TOPIC_TREE_ATTEMPTS - 1;
    organizations.save = (catalog) => {
      attempts += 1;
      return failures-- > 0 ? Promise.resolve(Err(new ConcurrencyError('OrganizationCustomFieldCatalog', TEST_TENANT_ID))) : save(catalog);
    };
    expect(expectOk(await promote.execute({ actor: tenantAdmin, productId, fieldId: plan }))).toEqual({ fieldId: plan });
    expect(attempts).toBe(TOPIC_TREE_ATTEMPTS);
    expect((await organizationFields()).map((f) => f.id)).toEqual([plan]);
    expect((await stored()).field(plan, await organizationFields())?.scope).toBe('ORGANIZATION');

    attempts = 0;
    organizations.save = () => {
      attempts += 1;
      return Promise.resolve(Err(new ConcurrencyError('OrganizationCustomFieldCatalog', TEST_TENANT_ID)));
    };
    organizations.outbox.length = 0;
    expectErr(await promote.execute({ actor: tenantAdmin, productId, fieldId: contract }), ConcurrencyError);
    expect(attempts).toBe(TOPIC_TREE_ATTEMPTS);
    nothingWritten();
    expect((await stored()).field(contract)?.scope).toBeUndefined();
  });
});
