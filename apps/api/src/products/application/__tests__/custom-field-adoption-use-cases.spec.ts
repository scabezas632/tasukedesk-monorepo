import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-custom-field-catalog.repository.js';
import { InMemoryOrganizationCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-organization-custom-field-catalog.repository.js';
import { InMemoryProductGroupRepository } from '../../../../test/in-memory/in-memory-product-group.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { scopeOf } from '../../domain/custom-field-catalog.js';
import { CustomFieldNotFoundError, CustomFieldSharedWithOrganizationError, InvalidCustomFieldDataError } from '../../domain/custom-field.errors.js';
import { OrganizationCustomFieldCatalog } from '../../domain/organization-custom-field-catalog.js';
import { OrganizationCustomFieldArchivedError, OrganizationCustomFieldNotFoundError } from '../../domain/organization-custom-field.errors.js';
import { Product } from '../../domain/product.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { AdoptOrganizationCustomField, AdoptOrganizationCustomFieldInProducts, StopUsingOrganizationCustomField } from '../custom-field-adoption.js';
import { AddCustomField, ChangeCustomField, ReorderCustomFields } from '../custom-field-administration.js';
import { GetCustomerForm, GetCustomFieldCatalog } from '../custom-field-reads.js';
import { CustomerProductSource } from '../customer-product-source.js';
import { OrganizationCustomFieldPolicy } from '../organization-custom-field-administration.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';
import { SetTopicFieldRule } from '../topic-field-rules.js';

const GHOST = '00000000-0000-7000-8000-0000000000ee';
const AGENT_ID = '00000000-0000-7000-8000-00000000ad02';
const agent = (tenantAdmin: boolean, memberships: { productId: string; role: 'PRODUCT_ADMIN' | 'AGENT' }[] = []): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT_ID, tenantAdmin, memberships, teamIds: [] });

describe('adopting organization custom fields in a product (ADR-0120 §2-§4, §6, §7)', () => {
  let products: InMemoryProductRepository;
  let catalogs: InMemoryCustomFieldCatalogRepository;
  let organizations: InMemoryOrganizationCustomFieldCatalogRepository;
  let trees: InMemoryTopicTreeRepository;
  let ctx: DomainContext;
  let productId: string;
  let otherProductId: string;
  let admin: ActorRef;
  let plan: string;
  let company: string;
  let adopt: AdoptOrganizationCustomField;
  let stopUsing: StopUsingOrganizationCustomField;
  let bulk: AdoptOrganizationCustomFieldInProducts;
  let add: AddCustomField;
  let change: ChangeCustomField;
  let reorder: ReorderCustomFields;
  let setRule: SetTopicFieldRule;

  const organization = async (): Promise<OrganizationCustomFieldCatalog> => (await organizations.findByTenant(TEST_TENANT_ID)).unwrap();
  const stored = async (id = productId) => (await catalogs.findByProduct(id)).unwrap();
  const composedField = async (fieldId: string, id = productId) => (await stored(id)).field(fieldId, await organizations.currentDefinitions());
  const aTopicWithRule = async (fieldId: string): Promise<string> => {
    const tree = expectOk(TopicTree.plant(productId));
    const topic = expectOk(tree.addTopic({ name: 'Incidencia', parentTopicId: null }, ctx));
    expectOk(await trees.save(tree));
    expectOk(await setRule.execute({ actor: admin, productId, topicId: topic, fieldId, rule: 'REQUIRED' }));
    return topic;
  };

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    catalogs = new InMemoryCustomFieldCatalogRepository();
    organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    trees = new InMemoryTopicTreeRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    const policy = new ProductConfigurationPolicy();
    const uow = new InMemoryUnitOfWork();
    adopt = new AdoptOrganizationCustomField(products, catalogs, organizations, trees, policy, uow, contexts);
    stopUsing = new StopUsingOrganizationCustomField(products, catalogs, organizations, trees, policy, uow, contexts);
    bulk = new AdoptOrganizationCustomFieldInProducts(products, catalogs, organizations, trees, new OrganizationCustomFieldPolicy(), uow, contexts);
    add = new AddCustomField(products, catalogs, organizations, trees, policy, uow, contexts);
    change = new ChangeCustomField(products, catalogs, organizations, trees, policy, uow, contexts);
    reorder = new ReorderCustomFields(products, catalogs, organizations, trees, policy, uow, contexts);
    setRule = new SetTopicFieldRule(products, catalogs, organizations, trees, policy, uow, contexts);
    const [a, b] = [expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx)), expectOk(Product.create({ name: 'Obras', prefix: 'OBR', timeZone: 'America/Santiago' }, ctx))];
    for (const product of [a, b]) expectOk(await products.save(product));
    [productId, otherProductId] = [a.id, b.id];
    admin = agent(false, [{ productId, role: 'PRODUCT_ADMIN' }]);
    const catalog = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    plan = expectOk(catalog.addField({ key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }] }, ctx));
    company = expectOk(catalog.addField({ key: 'companyId', label: 'Empresa', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN' }, ctx));
    expectOk(await organizations.save(catalog));
  });

  describe('adopt (PRODUCT_ADMIN of the product)', () => {
    it('adopts with the default rule given, composed with the organization part, and records the adoption', async () => {
      expectOk(await adopt.execute({ actor: admin, productId, fieldId: plan.toUpperCase(), defaultRule: 'REQUIRED', correlationId: 'corr-1' }));
      expect(await composedField(plan)).toMatchObject({ id: plan, scope: 'ORGANIZATION', key: 'plan', label: 'Plan', defaultRule: 'REQUIRED', archived: false });
      expect(catalogs.outbox.map((e) => [e.type, e.correlationId, e.payload])).toEqual([['products.custom-field-adopted', 'corr-1', { productId, fieldId: plan, key: 'plan' }]]);
    });

    it('refuses an actor that is not the PRODUCT_ADMIN of the product, the tenant admin included', async () => {
      for (const actor of [agent(true), agent(false, [{ productId, role: 'AGENT' }]), agent(false, [{ productId: otherProductId, role: 'PRODUCT_ADMIN' }])]) {
        expectErr(await adopt.execute({ actor, productId, fieldId: plan }), ProductAdministrationNotAllowedError);
      }
      expect(catalogs.outbox).toEqual([]);
    });

    it('refuses a field the organization does not have or archived', async () => {
      expectErr(await adopt.execute({ actor: admin, productId, fieldId: GHOST }), OrganizationCustomFieldNotFoundError);
      expectErr(await adopt.execute({ actor: admin, productId, fieldId: 'plan' }), OrganizationCustomFieldNotFoundError);
      const catalog = await organization();
      expectOk(catalog.archiveField(plan, ctx));
      expectOk(await organizations.save(catalog));
      expectErr(await adopt.execute({ actor: admin, productId, fieldId: plan }), OrganizationCustomFieldArchivedError);
    });
  });

  describe('the product part of an adopted field (§3)', () => {
    beforeEach(async () => {
      expectOk(await adopt.execute({ actor: admin, productId, fieldId: plan }));
    });

    it('changes the product part when the shared part sent is the organization one, and refuses another label', async () => {
      const shared = { label: 'Plan', help: null, options: [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }] };
      expectOk(await change.execute({ actor: admin, productId, fieldId: plan, field: { ...shared, defaultRule: 'REQUIRED', sharedWithIntegrations: true } }));
      expect(await composedField(plan)).toMatchObject({ defaultRule: 'REQUIRED', sharedWithIntegrations: true });
      expectErr(await change.execute({ actor: admin, productId, fieldId: plan, field: { ...shared, label: 'Otro nombre' } }), CustomFieldSharedWithOrganizationError);
    });

    it('lets an adopted field control a field of the product, and takes a topic rule', async () => {
      expectOk(await add.execute({ actor: admin, productId, field: { key: 'contract', label: 'Contrato', type: 'TEXT', condition: { fieldId: plan, values: ['enterprise'], raiseTo: 'REQUIRED' } } }));
      const topic = await aTopicWithRule(plan);
      expect((await trees.findByProduct(productId)).unwrap().topic(topic)?.fieldRules).toEqual([{ fieldId: plan, rule: 'REQUIRED' }]);
    });

    it('settles an adopted field the organization archived on the next write, dropping its topic rules', async () => {
      const topic = await aTopicWithRule(plan);
      const own = expectOk(await add.execute({ actor: admin, productId, field: { key: 'own', label: 'Propio', type: 'TEXT' } })).fieldId;
      const catalog = await organization();
      expectOk(catalog.archiveField(plan, ctx)); // as if the cascade of the archive had not reached this product
      expectOk(await organizations.save(catalog));
      expectOk(await reorder.execute({ actor: admin, productId, fieldIds: [own] }));
      expect((await stored()).toSnapshot().fields.find((f) => f.id === plan)?.archived).toBe(true);
      expect((await trees.findByProduct(productId)).unwrap().topic(topic)?.fieldRules).toBeUndefined();
    });
  });

  describe('stop using (§7)', () => {
    it('archives only the entry of this product and drops its topic rules; adopting again restores the same entry', async () => {
      expectOk(await adopt.execute({ actor: admin, productId, fieldId: plan }));
      expectOk(await adopt.execute({ actor: agent(false, [{ productId: otherProductId, role: 'PRODUCT_ADMIN' }]), productId: otherProductId, fieldId: plan }));
      const topic = await aTopicWithRule(plan);
      expectOk(await stopUsing.execute({ actor: admin, productId, fieldId: plan }));
      expect((await composedField(plan))?.archived).toBe(true);
      expect((await composedField(plan, otherProductId))?.archived).toBe(false);
      expect((await trees.findByProduct(productId)).unwrap().topic(topic)?.fieldRules).toBeUndefined();
      expectOk(await adopt.execute({ actor: admin, productId, fieldId: plan }));
      expect((await stored()).toSnapshot().fields.map((f) => [f.id, f.archived])).toEqual([[plan, false]]);
    });

    it('refuses a field of the product itself and one the product never adopted', async () => {
      const own = expectOk(await add.execute({ actor: admin, productId, field: { key: 'own', label: 'Propio', type: 'TEXT' } })).fieldId;
      expectErr(await stopUsing.execute({ actor: admin, productId, fieldId: own }), CustomFieldNotFoundError);
      expectErr(await stopUsing.execute({ actor: admin, productId, fieldId: plan }), CustomFieldNotFoundError);
    });
  });

  describe('composed reads (§2: the label, help and options are the organization\'s)', () => {
    const contact: () => ActorRef = () => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-00000000c001', companyScope: false, productId });

    it('shows an adopted field in the catalog view with its scope and the organization part, and a rename in the organization at once', async () => {
      expectOk(await adopt.execute({ actor: admin, productId, fieldId: plan }));
      const own = expectOk(await add.execute({ actor: admin, productId, field: { key: 'own', label: 'Propio', type: 'TEXT' } })).fieldId;
      const read = new GetCustomFieldCatalog(products, catalogs, trees, new ProductMemberReadPolicy(), organizations);
      const view = expectOk(await read.execute({ actor: admin, productId }));
      expect(view.fields.map((f) => [f.id, scopeOf(f), f.label, f.options.length, f.archived])).toEqual([
        [plan, 'ORGANIZATION', 'Plan', 2, false],
        [own, 'PRODUCT', 'Propio', 0, false],
      ]);
      const catalog = await organization();
      expectOk(catalog.changeField(plan, { label: 'Plan contratado', options: [{ value: 'basic', label: 'Básico' }] }, ctx));
      expectOk(await organizations.save(catalog));
      expect(expectOk(await read.execute({ actor: admin, productId })).fields[0]).toMatchObject({ label: 'Plan contratado', options: [{ value: 'basic', label: 'Básico' }] });
    });

    it('shows an adopted field in the customer form with the organization label, and never once the organization archived it', async () => {
      expectOk(await adopt.execute({ actor: admin, productId, fieldId: plan, defaultRule: 'REQUIRED' }));
      const form = new GetCustomerForm(catalogs, trees, new CustomerProductSource(new InMemoryProductGroupRepository(), products, trees), organizations, { suggestsArticles: () => Promise.resolve(false) });
      expect(expectOk(await form.execute({ actor: contact() })).fields).toEqual([
        { id: plan, key: 'plan', label: 'Plan', help: null, type: 'SELECT', fill: 'MANUAL', source: 'STATIC', options: [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }], defaultRule: 'REQUIRED', visibleToCustomer: true, condition: null },
      ]);
      const catalog = await organization();
      expectOk(catalog.archiveField(plan, ctx));
      expectOk(await organizations.save(catalog));
      expect(expectOk(await form.execute({ actor: contact() })).fields).toEqual([]);
    });
  });

  describe('adopting in several products at once (§2: the tenant admin, HIDDEN)', () => {
    it('adopts in every product given with HIDDEN (OPTIONAL for a CONTEXT field), reporting each product', async () => {
      const outcome = expectOk(await bulk.execute({ actor: agent(true), fieldId: plan, productIds: [productId, otherProductId.toUpperCase()] }));
      expect(outcome.products).toEqual([
        { productId, outcome: 'ADOPTED' },
        { productId: otherProductId, outcome: 'ADOPTED' },
      ]);
      for (const id of [productId, otherProductId]) expect((await composedField(plan, id))?.defaultRule).toBe('HIDDEN');
      expectOk(await bulk.execute({ actor: agent(true), fieldId: company, productIds: [productId] }));
      expect((await composedField(company))?.defaultRule).toBe('OPTIONAL');
    });

    it('reports a product that already uses it, one whose key is taken and one that does not exist, adopting in the rest', async () => {
      expectOk(await adopt.execute({ actor: admin, productId, fieldId: plan }));
      expectOk(await add.execute({ actor: agent(false, [{ productId: otherProductId, role: 'PRODUCT_ADMIN' }]), productId: otherProductId, field: { key: 'Plan', label: 'Plan local', type: 'TEXT' } }));
      const outcome = expectOk(await bulk.execute({ actor: agent(true), fieldId: plan, productIds: [productId, otherProductId, GHOST] }));
      expect(outcome.products).toEqual([
        { productId, outcome: 'ALREADY_ADOPTED' },
        { productId: otherProductId, outcome: 'CUSTOM_FIELD_KEY_TAKEN' },
        { productId: GHOST, outcome: 'PRODUCT_NOT_FOUND' },
      ]);
    });

    it('leaves untouched a product that already uses it and has nothing to settle', async () => {
      expectOk(await adopt.execute({ actor: admin, productId, fieldId: plan }));
      const before = (await stored()).toSnapshot();
      const published = catalogs.outbox.length;
      const outcome = expectOk(await bulk.execute({ actor: agent(true), fieldId: plan, productIds: [productId] }));
      expect(outcome.products).toEqual([{ productId, outcome: 'ALREADY_ADOPTED' }]);
      expect((await stored()).toSnapshot()).toEqual(before);
      expect(catalogs.outbox).toHaveLength(published);
    });

    it('reports a product that already uses it as such even when the write settles another field, dropping that field\'s topic rules', async () => {
      expectOk(await adopt.execute({ actor: admin, productId, fieldId: plan }));
      expectOk(await adopt.execute({ actor: admin, productId, fieldId: company }));
      const topic = await aTopicWithRule(plan);
      const catalog = await organization();
      expectOk(catalog.archiveField(plan, ctx)); // as if the cascade of the archive had not reached this product
      expectOk(await organizations.save(catalog));
      const outcome = expectOk(await bulk.execute({ actor: agent(true), fieldId: company, productIds: [productId] }));
      expect(outcome.products).toEqual([{ productId, outcome: 'ALREADY_ADOPTED' }]);
      expect((await stored()).toSnapshot().fields.find((f) => f.id === plan)?.archived).toBe(true);
      expect((await trees.findByProduct(productId)).unwrap().topic(topic)?.fieldRules).toBeUndefined();
    });

    it('refuses an actor that is not the tenant admin, an unknown field and a list that is empty, repeated or too long', async () => {
      expectErr(await bulk.execute({ actor: admin, fieldId: plan, productIds: [productId] }), ProductAdministrationNotAllowedError);
      expectErr(await bulk.execute({ actor: agent(true), fieldId: GHOST, productIds: [productId] }), OrganizationCustomFieldNotFoundError);
      for (const productIds of [[], [productId, productId.toUpperCase()], Array.from({ length: 51 }, () => GHOST)]) {
        expect(expectErr(await bulk.execute({ actor: agent(true), fieldId: plan, productIds }), InvalidCustomFieldDataError).field).toBe('productIds');
      }
      expect(catalogs.outbox).toEqual([]);
    });
  });
});
