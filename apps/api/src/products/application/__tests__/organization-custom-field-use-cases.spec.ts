import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCustomFieldUnificationRepository } from '../../../../test/in-memory/in-memory-custom-field-unification.repository.js';
import { InMemoryCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-custom-field-catalog.repository.js';
import { InMemoryProductReader } from '../../../../test/in-memory/in-memory-product.reader.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryOrganizationCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-organization-custom-field-catalog.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { CustomFieldCatalog } from '../../domain/custom-field-catalog.js';
import { InvalidCustomFieldDataError } from '../../domain/custom-field.errors.js';
import { OrganizationCustomFieldArchivedError, OrganizationCustomFieldInUseError, OrganizationCustomFieldKeyTakenError, OrganizationCustomFieldNotFoundError } from '../../domain/organization-custom-field.errors.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { TopicTree } from '../../domain/topic-tree.js';
import {
  AddOrganizationCustomField,
  ArchiveOrganizationCustomField,
  ChangeOrganizationCustomField,
  GetOrganizationCustomFieldCatalog,
  OrganizationCustomFieldPolicy,
  RestoreOrganizationCustomField,
} from '../organization-custom-field-administration.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad01';
const agent = (tenantAdmin: boolean, memberships: { productId: string; role: 'PRODUCT_ADMIN' | 'SUPERVISOR' | 'AGENT' }[] = []): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADMIN_ID,
  tenantAdmin,
  memberships,
  teamIds: [],
});
const tenantAdmin = agent(true);
const PLAN = { key: 'plan', label: 'Plan', help: 'Lo contratado', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }] } as const;

describe('organization custom field use cases (ADR-0120 §1, §6, §7)', () => {
  let organizations: InMemoryOrganizationCustomFieldCatalogRepository;
  let catalogs: InMemoryCustomFieldCatalogRepository;
  let trees: InMemoryTopicTreeRepository;
  let products: InMemoryProductRepository;
  let ctx: DomainContext;
  let add: AddOrganizationCustomField;
  let change: ChangeOrganizationCustomField;
  let archive: ArchiveOrganizationCustomField;
  let restore: RestoreOrganizationCustomField;
  let read: GetOrganizationCustomFieldCatalog;

  const addPlan = async (): Promise<string> => expectOk(await add.execute({ actor: tenantAdmin, field: PLAN })).fieldId;
  const definitions = async () => organizations.currentDefinitions();
  /** A product that adopted `fieldId`, and optionally has a field of its own the adopted one controls. */
  const adoptIn = async (productId: string, fieldId: string, controls = false): Promise<void> => {
    const catalog = expectOk(CustomFieldCatalog.open(productId));
    const definition = (await definitions()).find((d) => d.id === fieldId);
    if (definition === undefined) throw new Error('missing definition');
    expectOk(catalog.adoptOrganizationField({ ...definition, key: 'plan', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', trust: null }, {}, ctx));
    if (controls) expectOk(catalog.addField({ key: 'contract', label: 'Contrato', type: 'TEXT', condition: { fieldId, values: ['enterprise'], raiseTo: 'REQUIRED' } }, ctx, await definitions()));
    expectOk(await catalogs.save(catalog));
  };
  const productField = async (productId: string, fieldId: string) => (await catalogs.findByProduct(productId)).unwrap().field(fieldId, await definitions());

  beforeEach(() => {
    organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    catalogs = new InMemoryCustomFieldCatalogRepository();
    trees = new InMemoryTopicTreeRepository();
    products = new InMemoryProductRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    const policy = new OrganizationCustomFieldPolicy();
    const uow = new InMemoryUnitOfWork();
    add = new AddOrganizationCustomField(organizations, catalogs, trees, policy, uow, contexts, new InMemoryCustomFieldUnificationRepository());
    change = new ChangeOrganizationCustomField(organizations, catalogs, trees, policy, uow, contexts, new InMemoryCustomFieldUnificationRepository());
    archive = new ArchiveOrganizationCustomField(organizations, catalogs, trees, policy, uow, contexts, new InMemoryCustomFieldUnificationRepository());
    restore = new RestoreOrganizationCustomField(organizations, catalogs, trees, policy, uow, contexts, new InMemoryCustomFieldUnificationRepository());
    read = new GetOrganizationCustomFieldCatalog(organizations, catalogs, new InMemoryProductReader(products), policy);
  });

  describe('who keeps and who reads the catalog (§6)', () => {
    it.each<[string, ActorRef]>([
      ['a PRODUCT_ADMIN', agent(false, [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }])],
      ['a supervisor', agent(false, [{ productId: PRODUCT, role: 'SUPERVISOR' }])],
      ['a contact', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-00000000c001', companyScope: false, productId: PRODUCT }],
    ])('refuses every write to %s, writing nothing', async (_, actor) => {
      expectErr(await add.execute({ actor, field: PLAN }), ProductAdministrationNotAllowedError);
      expectErr(await archive.execute({ actor, fieldId: PRODUCT }), ProductAdministrationNotAllowedError);
      expect(organizations.outbox).toEqual([]);
    });

    it('lets the tenant admin and a PRODUCT_ADMIN of some product read it; nobody else', async () => {
      const fieldId = await addPlan();
      const view = expectOk(await read.execute({ actor: tenantAdmin }));
      expect(view.maxActiveFields).toBe(30);
      expect(view.fields.map((f) => [f.id, f.key, f.label, f.archived])).toEqual([[fieldId, 'plan', 'Plan', false]]);
      expectOk(await read.execute({ actor: agent(false, [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }]) }));
      expectErr(await read.execute({ actor: agent(false, [{ productId: PRODUCT, role: 'SUPERVISOR' }]) }), ProductAdministrationNotAllowedError);
    });

    it('reads an organization without a catalog as empty', async () => {
      expect(expectOk(await read.execute({ actor: tenantAdmin })).fields).toEqual([]);
    });
  });

  describe('the products that use each field (§12)', () => {
    const aProduct = async (name: string, prefix: string): Promise<string> => {
      const product = expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, ctx));
      expectOk(await products.save(product));
      return product.id;
    };

    it('names, for the tenant admin, the products where each field is adopted and active, by name, from one read of the product catalogs', async () => {
      const plan = await addPlan();
      const vip = expectOk(await add.execute({ actor: tenantAdmin, field: { key: 'vip', label: 'VIP', type: 'CHECKBOX' } })).fieldId;
      const [obras, compras, ventas] = [await aProduct('Obras', 'OBR'), await aProduct('Compras', 'COM'), await aProduct('Ventas', 'VEN')];
      for (const productId of [obras, compras, ventas]) await adoptIn(productId, plan);
      const stopped = (await catalogs.findByProduct(ventas)).unwrap();
      expectOk(stopped.archiveField(plan, ctx, await definitions()));
      expectOk(await catalogs.save(stopped));
      let reads = 0;
      const findWithAdoptedFields = catalogs.findWithAdoptedFields.bind(catalogs);
      catalogs.findWithAdoptedFields = () => {
        reads += 1;
        return findWithAdoptedFields();
      };
      const view = expectOk(await read.execute({ actor: tenantAdmin }));
      expect(view.fields.map((f) => [f.id, f.adoptedBy])).toEqual([
        [plan, [{ productId: compras, name: 'Compras' }, { productId: obras, name: 'Obras' }]],
        [vip, []],
      ]);
      expect(reads).toBe(1);
    });

    // ADR-0115 §4: deactivating a product keeps its configuration, so the field stays in use there and archiving it must still be weighed against that product.
    it('names an inactive product that adopted the field', async () => {
      const plan = await addPlan();
      const obras = await aProduct('Obras', 'OBR');
      await adoptIn(obras, plan);
      const product = (await products.findById(obras)).unwrap();
      product.deactivate(ctx);
      expectOk(await products.save(product));
      expect(expectOk(await read.execute({ actor: tenantAdmin })).fields[0]?.adoptedBy).toEqual([{ productId: obras, name: 'Obras' }]);
    });

    it('names every adopting product, however many: the read of their names is not cut at a page size', async () => {
      const plan = await addPlan();
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const adopters: { productId: string; name: string }[] = [];
      for (let i = 0; i < 60; i += 1) {
        const name = `Producto ${String(i).padStart(2, '0')}`;
        const productId = await aProduct(name, `P${letters[Math.floor(i / 26)]}${letters[i % 26]}`);
        await adoptIn(productId, plan);
        adopters.push({ productId, name });
      }
      expect(expectOk(await read.execute({ actor: tenantAdmin })).fields[0]?.adoptedBy).toEqual(adopters);
    });

    it('names no product for a field the organization archived', async () => {
      const plan = await addPlan();
      await adoptIn(await aProduct('Obras', 'OBR'), plan);
      expectOk(await archive.execute({ actor: tenantAdmin, fieldId: plan }));
      expect(expectOk(await read.execute({ actor: tenantAdmin })).fields[0]?.adoptedBy).toEqual([]);
    });

    // ADR-0017 least privilege: which products use a field is the organization's view; a PRODUCT_ADMIN reads the catalog only to adopt from it.
    it('names no product to a PRODUCT_ADMIN, not even the ones they administer, and reads no product catalog for them', async () => {
      const plan = await addPlan();
      const obras = await aProduct('Obras', 'OBR');
      await adoptIn(obras, plan);
      catalogs.findWithAdoptedFields = () => Promise.reject(new Error('must not be read'));
      const view = expectOk(await read.execute({ actor: agent(false, [{ productId: obras, role: 'PRODUCT_ADMIN' }]) }));
      expect(view.fields.map((f) => f.adoptedBy)).toEqual([undefined]);
    });
  });

  describe('lifecycle', () => {
    it('adds, changes, archives and restores a field, each event with its id and key only, stamped with the admin', async () => {
      const fieldId = await addPlan();
      expectOk(await change.execute({ actor: tenantAdmin, fieldId: fieldId.toUpperCase(), field: { ...PLAN, label: 'Plan contratado' }, correlationId: 'corr-1' }));
      expectOk(await archive.execute({ actor: tenantAdmin, fieldId }));
      expectOk(await restore.execute({ actor: tenantAdmin, fieldId }));
      expect(organizations.outbox.map((e) => [e.type, e.actor, e.payload])).toEqual(
        ['added', 'changed', 'archived', 'restored'].map((what) => [`products.organization-custom-field-${what}`, { type: 'AGENT', id: ADMIN_ID }, { fieldId, key: 'plan' }]),
      );
      expect(organizations.outbox[1]?.correlationId).toBe('corr-1');
      expect((await definitions()).map((d) => [d.label, d.archived])).toEqual([['Plan contratado', false]]);
    });

    it('writes nothing for a change that changes nothing, and answers the domain refusals', async () => {
      const fieldId = await addPlan();
      organizations.outbox.length = 0;
      expectOk(await change.execute({ actor: tenantAdmin, fieldId, field: PLAN }));
      expect(organizations.outbox).toEqual([]);
      expectErr(await add.execute({ actor: tenantAdmin, field: { ...PLAN, key: 'PLAN' } }), OrganizationCustomFieldKeyTakenError);
      expectErr(await add.execute({ actor: tenantAdmin, field: { ...PLAN, key: 'other', label: '' } }), InvalidCustomFieldDataError);
      expectErr(await change.execute({ actor: tenantAdmin, fieldId: 'not-an-id', field: PLAN }), OrganizationCustomFieldNotFoundError);
      expectErr(await archive.execute({ actor: tenantAdmin, fieldId: PRODUCT }), OrganizationCustomFieldNotFoundError);
      expectOk(await archive.execute({ actor: tenantAdmin, fieldId }));
      expectErr(await change.execute({ actor: tenantAdmin, fieldId, field: { ...PLAN, label: 'Otro' } }), OrganizationCustomFieldArchivedError);
    });
  });

  describe('what the products that adopted it see (§2, §7)', () => {
    it('shows a change of the label and options in every product that adopted it, without writing the products', async () => {
      const fieldId = await addPlan();
      await adoptIn(PRODUCT, fieldId);
      await adoptIn(OTHER_PRODUCT, fieldId);
      catalogs.outbox.length = 0;
      expectOk(await change.execute({ actor: tenantAdmin, fieldId, field: { ...PLAN, label: 'Plan contratado', options: [...PLAN.options, { value: 'pro', label: 'Pro' }] } }));
      for (const productId of [PRODUCT, OTHER_PRODUCT]) expect((await productField(productId, fieldId))?.label).toBe('Plan contratado');
      expect(catalogs.outbox).toEqual([]);
    });

    // ADR-0143 §1-§2: the file configuration is shared: a change in the organization reaches every product that adopted the field, without writing the products.
    it('shares the maxFiles and accepts of a FILE field with every product that adopted it', async () => {
      const fieldId = expectOk(await add.execute({ actor: tenantAdmin, field: { key: 'plans', label: 'Planos', type: 'FILE', maxFiles: 2, accepts: ['PDF'] } })).fieldId;
      const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
      const definition = (await definitions()).find((d) => d.id === fieldId);
      if (definition === undefined) throw new Error('missing definition');
      expectOk(catalog.adoptOrganizationField(definition, {}, ctx));
      expectOk(await catalogs.save(catalog));
      expect(await productField(PRODUCT, fieldId)).toMatchObject({ type: 'FILE', maxFiles: 2, accepts: ['PDF'] });
      catalogs.outbox.length = 0;
      expectOk(await change.execute({ actor: tenantAdmin, fieldId, field: { label: 'Planos', maxFiles: 6, accepts: ['PDF', 'IMAGE'] } }));
      expect(await productField(PRODUCT, fieldId)).toMatchObject({ maxFiles: 6, accepts: ['IMAGE', 'PDF'] });
      expect(catalogs.outbox).toEqual([]);
      expect(organizations.outbox.map((e) => [e.type, e.payload])).toEqual([
        ['products.organization-custom-field-added', { fieldId, key: 'plans' }],
        ['products.organization-custom-field-changed', { fieldId, key: 'plans' }],
      ]);
      const read1 = expectOk(await read.execute({ actor: tenantAdmin }));
      expect(read1.fields.find((f) => f.id === fieldId)).toMatchObject({ maxFiles: 6, accepts: ['IMAGE', 'PDF'] });
    });

    it('refuses removing an option a product condition compares, naming the products, and allows removing one nobody compares', async () => {
      const fieldId = await addPlan();
      await adoptIn(PRODUCT, fieldId, true);
      await adoptIn(OTHER_PRODUCT, fieldId);
      const refused = expectErr(await change.execute({ actor: tenantAdmin, fieldId, field: { ...PLAN, options: [PLAN.options[0]] } }), OrganizationCustomFieldInUseError);
      expect(refused.productIds).toEqual([PRODUCT]);
      expect((await definitions())[0]?.options).toHaveLength(2);
      expectOk(await change.execute({ actor: tenantAdmin, fieldId, field: { ...PLAN, options: [PLAN.options[1]] } }));
    });

    it('refuses archiving a field that controls an active field in some product, naming the products, writing nothing', async () => {
      const fieldId = await addPlan();
      await adoptIn(PRODUCT, fieldId, true);
      organizations.outbox.length = 0;
      const refused = expectErr(await archive.execute({ actor: tenantAdmin, fieldId }), OrganizationCustomFieldInUseError);
      expect(refused.productIds).toEqual([PRODUCT]);
      expect(organizations.outbox).toEqual([]);
      expect((await definitions())[0]?.archived).toBe(false);
    });

    it('archives the entry of every product that adopted it and drops its topic rules in the same unit of work; restoring does not bring it back', async () => {
      const fieldId = await addPlan();
      await adoptIn(PRODUCT, fieldId);
      await adoptIn(OTHER_PRODUCT, fieldId);
      const tree = expectOk(TopicTree.plant(PRODUCT));
      const topic = expectOk(tree.addTopic({ name: 'Incidencia', parentTopicId: null }, ctx));
      expectOk(tree.setFieldRule(topic, fieldId, 'REQUIRED', ctx));
      expectOk(await trees.save(tree));
      catalogs.outbox.length = 0;
      expectOk(await archive.execute({ actor: tenantAdmin, fieldId }));
      for (const productId of [PRODUCT, OTHER_PRODUCT]) expect((await catalogs.findByProduct(productId)).unwrap().toSnapshot().fields[0]?.archived).toBe(true);
      expect(catalogs.outbox.map((e) => [e.type, e.payload])).toEqual([
        ['products.custom-field-archived', { productId: PRODUCT, fieldId }],
        ['products.custom-field-archived', { productId: OTHER_PRODUCT, fieldId }],
      ]);
      expect((await trees.findByProduct(PRODUCT)).unwrap().topic(topic)?.fieldRules ?? []).toEqual([]);
      expectOk(await restore.execute({ actor: tenantAdmin, fieldId }));
      expect((await productField(PRODUCT, fieldId))?.archived).toBe(true);
    });

    it('decides and writes on one read of the products that adopted it', async () => {
      const fieldId = await addPlan();
      await adoptIn(PRODUCT, fieldId);
      let reads = 0;
      const findAdopting = catalogs.findAdopting.bind(catalogs);
      catalogs.findAdopting = (id) => {
        reads += 1;
        return findAdopting(id);
      };
      expectOk(await archive.execute({ actor: tenantAdmin, fieldId }));
      expect(reads).toBe(1);
    });

    it('drops the topic rules of every field a product settles while archiving it', async () => {
      const fieldId = await addPlan();
      const vip = expectOk(await add.execute({ actor: tenantAdmin, field: { key: 'vip', label: 'VIP', type: 'CHECKBOX' } })).fieldId;
      const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
      for (const definition of await definitions()) expectOk(catalog.adoptOrganizationField(definition, {}, ctx));
      expectOk(await catalogs.save(catalog));
      const tree = expectOk(TopicTree.plant(PRODUCT));
      const topic = expectOk(tree.addTopic({ name: 'Incidencia', parentTopicId: null }, ctx));
      expectOk(tree.setFieldRule(topic, vip, 'REQUIRED', ctx));
      expectOk(await trees.save(tree));
      const organization = (await organizations.findByTenant(TEST_TENANT_ID)).unwrap();
      expectOk(organization.archiveField(vip, ctx)); // as if the cascade of that archive had not reached the product
      expectOk(await organizations.save(organization));
      expectOk(await archive.execute({ actor: tenantAdmin, fieldId }));
      expect((await catalogs.findByProduct(PRODUCT)).unwrap().toSnapshot().fields.map((f) => f.archived)).toEqual([true, true]);
      expect((await trees.findByProduct(PRODUCT)).unwrap().topic(topic)?.fieldRules ?? []).toEqual([]);
    });

    it('leaves alone a product that had stopped using it', async () => {
      const fieldId = await addPlan();
      await adoptIn(PRODUCT, fieldId);
      const catalog = (await catalogs.findByProduct(PRODUCT)).unwrap();
      expectOk(catalog.archiveField(fieldId, ctx));
      expectOk(await catalogs.save(catalog));
      catalogs.outbox.length = 0;
      expectOk(await archive.execute({ actor: tenantAdmin, fieldId }));
      expect(catalogs.outbox).toEqual([]);
      expect((await catalogs.findByProduct(PRODUCT)).unwrap().toSnapshot().version).toBe(2);
    });
  });
});
