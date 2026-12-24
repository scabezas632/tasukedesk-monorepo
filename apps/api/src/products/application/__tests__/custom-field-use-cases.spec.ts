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
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { CustomFieldArchivedError, CustomFieldControlsOthersError, CustomFieldKeyTakenError, CustomFieldNotFoundError, CustomerFormNotAllowedError, CustomerFormRequiresAliasError, CustomFieldUnifyingError, InvalidCustomFieldDataError } from '../../domain/custom-field.errors.js';
import { Product } from '../../domain/product.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { TopicArchivedError, TopicNotFoundError } from '../../domain/topic.errors.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { AddCustomField, ArchiveCustomField, ChangeCustomField, ReorderCustomFields, RestoreCustomField } from '../custom-field-administration.js';
import { GetCustomerForm, GetCustomFieldCatalog } from '../custom-field-reads.js';
import { CustomerProductSource } from '../customer-product-source.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';
import { ClearTopicFieldRule, SetTopicFieldRule } from '../topic-field-rules.js';

const GHOST = '00000000-0000-7000-8000-0000000000ee';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const memberOf = (productId: string, role: 'PRODUCT_ADMIN' | 'SUPERVISOR' | 'AGENT'): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADMIN_ID,
  tenantAdmin: false,
  memberships: [{ productId, role }],
  teamIds: [],
});
const contactOf = (productId: string): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-00000000c001', companyScope: false, productId });

describe('custom field use cases (ADR-0118 §2, §4, §9-§10)', () => {
  let products: InMemoryProductRepository;
  let catalogs: InMemoryCustomFieldCatalogRepository;
  let trees: InMemoryTopicTreeRepository;
  let ctx: DomainContext;
  let productId: string;
  let admin: ActorRef;
  let add: AddCustomField;
  let change: ChangeCustomField;
  let reorder: ReorderCustomFields;
  let archive: ArchiveCustomField;
  let restore: RestoreCustomField;
  let setRule: SetTopicFieldRule;
  let clearRule: ClearTopicFieldRule;
  let read: GetCustomFieldCatalog;
  let form: GetCustomerForm;
  /** The products whose widget suggests articles. */
  let suggesting: Set<string>;
  let uow: InMemoryUnitOfWork;

  const addText = async (key: string, more: Record<string, unknown> = {}): Promise<string> =>
    expectOk(await add.execute({ actor: admin, productId, field: { key, label: `Label ${key}`, type: 'TEXT', ...more } })).fieldId;
  const plantTopics = async (): Promise<{ incident: string; login: string; archived: string }> => {
    const tree = expectOk(TopicTree.plant(productId));
    const incident = expectOk(tree.addTopic({ name: 'Incidencia', parentTopicId: null }, ctx));
    const login = expectOk(tree.addTopic({ name: 'Login', parentTopicId: incident }, ctx));
    const archived = expectOk(tree.addTopic({ name: 'Viejo', parentTopicId: null }, ctx));
    expectOk(tree.archiveTopic(archived, ctx));
    expectOk(await trees.save(tree));
    return { incident, login, archived };
  };
  const rulesOf = async (topicId: string) => (await trees.findByProduct(productId)).unwrap().topic(topicId)?.fieldRules;

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    catalogs = new InMemoryCustomFieldCatalogRepository();
    trees = new InMemoryTopicTreeRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    const policy = new ProductConfigurationPolicy();
    uow = new InMemoryUnitOfWork();
    const organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    add = new AddCustomField(products, catalogs, organizations, trees, policy, uow, contexts);
    change = new ChangeCustomField(products, catalogs, organizations, trees, policy, uow, contexts);
    reorder = new ReorderCustomFields(products, catalogs, organizations, trees, policy, uow, contexts);
    archive = new ArchiveCustomField(products, catalogs, organizations, trees, policy, uow, contexts);
    restore = new RestoreCustomField(products, catalogs, organizations, trees, policy, uow, contexts);
    setRule = new SetTopicFieldRule(products, catalogs, organizations, trees, policy, uow, contexts);
    clearRule = new ClearTopicFieldRule(products, catalogs, organizations, trees, policy, uow, contexts);
    read = new GetCustomFieldCatalog(products, catalogs, trees, new ProductMemberReadPolicy(), organizations);
    suggesting = new Set();
    form = new GetCustomerForm(catalogs, trees, new CustomerProductSource(new InMemoryProductGroupRepository(), products, trees), organizations, { suggestsArticles: (id) => Promise.resolve(suggesting.has(id)) });
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
    expectOk(await products.save(product));
    productId = product.id;
    admin = memberOf(productId, 'PRODUCT_ADMIN');
  });

  describe('writes on the catalog (PRODUCT_ADMIN only)', () => {
    it('adds the first field, storing the catalog, with an event stamped with the admin and the correlation', async () => {
      const { fieldId } = expectOk(await add.execute({ actor: admin, productId: productId.toUpperCase(), field: { key: 'projectId', label: 'Obra', type: 'TEXT' }, correlationId: 'corr-1' }));
      expect((await catalogs.findByProduct(productId)).unwrap().field(fieldId)?.key).toBe('projectId');
      expect(catalogs.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['products.custom-field-added', { type: 'AGENT', id: ADMIN_ID }, 'corr-1', { productId, fieldId, fieldType: 'TEXT', fill: 'MANUAL', source: 'STATIC', trust: null }],
      ]);
    });

    it.each([
      ['a supervisor', (p: string) => memberOf(p, 'SUPERVISOR')],
      ['an agent', (p: string) => memberOf(p, 'AGENT')],
      ['the admin of another product', () => memberOf(OTHER_PRODUCT, 'PRODUCT_ADMIN')],
    ])('refuses %s, writing nothing', async (_, actor) => {
      expectErr(await add.execute({ actor: actor(productId), productId, field: { key: 'a', label: 'A', type: 'TEXT' } }), ProductAdministrationNotAllowedError);
      expect(catalogs.outbox).toEqual([]);
    });

    it('refuses a product that does not exist, and a value that is not an id', async () => {
      expectErr(await add.execute({ actor: memberOf(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, field: { key: 'a', label: 'A', type: 'TEXT' } }), ProductNotFoundError);
      expectErr(await add.execute({ actor: memberOf('ibu', 'PRODUCT_ADMIN'), productId: 'ibu', field: { key: 'a', label: 'A', type: 'TEXT' } }), ProductNotFoundError);
    });

    it('answers the domain refusal and writes nothing', async () => {
      await addText('projectId');
      catalogs.outbox.length = 0;
      expectErr(await add.execute({ actor: admin, productId, field: { key: 'projectid', label: 'Otra', type: 'TEXT' } }), CustomFieldKeyTakenError);
      expect(catalogs.outbox).toEqual([]);
    });

    it('changes, reorders and restores a field; an unknown or non-id field is not found', async () => {
      const a = await addText('a');
      const b = await addText('b');
      expectOk(await change.execute({ actor: admin, productId, fieldId: a.toUpperCase(), field: { label: 'Nuevo nombre', defaultRule: 'REQUIRED' } }));
      expectOk(await reorder.execute({ actor: admin, productId, fieldIds: [b, a] }));
      expectOk(await archive.execute({ actor: admin, productId, fieldId: b }));
      expectOk(await restore.execute({ actor: admin, productId, fieldId: b }));
      const fields = (await catalogs.findByProduct(productId)).unwrap().fields();
      expect(fields.map((f) => [f.key, f.label, f.defaultRule, f.archived])).toEqual([
        ['b', 'Label b', 'OPTIONAL', false],
        ['a', 'Nuevo nombre', 'REQUIRED', false],
      ]);
      expectErr(await change.execute({ actor: admin, productId, fieldId: GHOST, field: { label: 'X' } }), CustomFieldNotFoundError);
      expectErr(await archive.execute({ actor: admin, productId, fieldId: 'not-an-id' }), CustomFieldNotFoundError);
    });

    it('retries a conflict with another admin and answers it after the last attempt', async () => {
      await addText('a');
      let failures = 2;
      const save = catalogs.save.bind(catalogs);
      catalogs.save = (catalog) => (failures-- > 0 ? Promise.resolve(Err(new ConcurrencyError('CustomFieldCatalog', productId))) : save(catalog));
      expectOk(await add.execute({ actor: admin, productId, field: { key: 'b', label: 'B', type: 'TEXT' } }));
      catalogs.save = () => Promise.resolve(Err(new ConcurrencyError('CustomFieldCatalog', productId)));
      expectErr(await add.execute({ actor: admin, productId, field: { key: 'c', label: 'C', type: 'TEXT' } }), ConcurrencyError);
    });
  });

  describe('archiving a field drops its topic rules (§4)', () => {
    it('drops the rules in the same unit of work and records it', async () => {
      const { incident, login } = await plantTopics();
      const a = await addText('a');
      const b = await addText('b');
      expectOk(await setRule.execute({ actor: admin, productId, topicId: incident, fieldId: a, rule: 'REQUIRED' }));
      expectOk(await setRule.execute({ actor: admin, productId, topicId: login, fieldId: a, rule: 'HIDDEN' }));
      expectOk(await setRule.execute({ actor: admin, productId, topicId: login, fieldId: b, rule: 'OPTIONAL' }));
      expectOk(await archive.execute({ actor: admin, productId, fieldId: a }));
      expect(await rulesOf(incident)).toBeUndefined();
      expect(await rulesOf(login)).toEqual([{ fieldId: b, rule: 'OPTIONAL' }]);
      expect(trees.outbox.at(-1)).toMatchObject({ type: 'products.topic-field-rules-dropped', payload: { productId, fieldId: a, count: 2 } });
    });

    it('writes nothing on the tree when no topic had a rule for it, nor when the product has no tree', async () => {
      const a = await addText('a');
      expectOk(await archive.execute({ actor: admin, productId, fieldId: a }));
      await plantTopics();
      const b = await addText('b');
      trees.outbox.length = 0;
      expectOk(await archive.execute({ actor: admin, productId, fieldId: b }));
      expect(trees.outbox).toEqual([]);
    });

    it('rolls back the archive when it controls an active field', async () => {
      const controller = expectOk(await add.execute({ actor: admin, productId, field: { key: 'platform', label: 'P', type: 'CHECKBOX' } })).fieldId;
      const dependent = await addText('detail', { condition: { fieldId: controller, values: ['true'], raiseTo: 'REQUIRED' } });
      expect(expectErr(await archive.execute({ actor: admin, productId, fieldId: controller }), CustomFieldControlsOthersError).dependentFieldId).toBe(dependent);
      expect((await catalogs.findByProduct(productId)).unwrap().field(controller)?.archived).toBe(false);
    });
  });

  describe('topic rules (§4)', () => {
    it('sets and clears a rule, recording the rule it had before', async () => {
      const { incident } = await plantTopics();
      const a = await addText('a');
      expectOk(await setRule.execute({ actor: admin, productId, topicId: incident.toUpperCase(), fieldId: a, rule: 'REQUIRED' }));
      expectOk(await setRule.execute({ actor: admin, productId, topicId: incident, fieldId: a, rule: 'HIDDEN' }));
      expect(await rulesOf(incident)).toEqual([{ fieldId: a, rule: 'HIDDEN' }]);
      expectOk(await clearRule.execute({ actor: admin, productId, topicId: incident, fieldId: a }));
      expect(await rulesOf(incident)).toBeUndefined();
      expect(trees.outbox.slice(-3).map((e) => [e.type, e.payload])).toEqual([
        ['products.topic-field-rule-set', { productId, topicId: incident, fieldId: a, from: null, to: 'REQUIRED' }],
        ['products.topic-field-rule-set', { productId, topicId: incident, fieldId: a, from: 'REQUIRED', to: 'HIDDEN' }],
        ['products.topic-field-rule-cleared', { productId, topicId: incident, fieldId: a }],
      ]);
    });

    it('refuses a topic of another product or none, an archived topic, an archived or unknown field, and a non-admin', async () => {
      const { incident, archived } = await plantTopics();
      const a = await addText('a');
      expectErr(await setRule.execute({ actor: admin, productId, topicId: GHOST, fieldId: a, rule: 'REQUIRED' }), TopicNotFoundError);
      expectErr(await setRule.execute({ actor: admin, productId, topicId: 'x', fieldId: a, rule: 'REQUIRED' }), TopicNotFoundError);
      expectErr(await setRule.execute({ actor: admin, productId, topicId: archived, fieldId: a, rule: 'REQUIRED' }), TopicArchivedError);
      expectErr(await setRule.execute({ actor: admin, productId, topicId: incident, fieldId: GHOST, rule: 'REQUIRED' }), CustomFieldNotFoundError);
      expectOk(await archive.execute({ actor: admin, productId, fieldId: a }));
      expectErr(await setRule.execute({ actor: admin, productId, topicId: incident, fieldId: a, rule: 'REQUIRED' }), CustomFieldArchivedError);
      expectErr(await setRule.execute({ actor: memberOf(productId, 'AGENT'), productId, topicId: incident, fieldId: a, rule: 'REQUIRED' }), ProductAdministrationNotAllowedError);
    });

    it('refuses setting or clearing a rule on a CONTEXT field (§4: it has none), and takes one on a SUGGESTED field', async () => {
      const { incident } = await plantTopics();
      const plan = await addText('plan', { fill: 'CONTEXT', trust: 'TOKEN' });
      const project = await addText('project', { fill: 'SUGGESTED' });
      trees.outbox.length = 0;
      expect(expectErr(await setRule.execute({ actor: admin, productId, topicId: incident, fieldId: plan, rule: 'REQUIRED' }), InvalidCustomFieldDataError).field).toBe('fill');
      expect(expectErr(await clearRule.execute({ actor: admin, productId, topicId: incident, fieldId: plan }), InvalidCustomFieldDataError).field).toBe('fill');
      expect(trees.outbox).toEqual([]);
      expectOk(await setRule.execute({ actor: admin, productId, topicId: incident, fieldId: project, rule: 'REQUIRED' }));
      expect(await rulesOf(incident)).toEqual([{ fieldId: project, rule: 'REQUIRED' }]);
    });

    it('refuses setting or clearing a rule of a field being unified with the organization (ADR-0120 §5: read only)', async () => {
      const { incident } = await plantTopics();
      const a = await addText('a');
      const catalog = (await catalogs.findByProduct(productId)).unwrap();
      const target = { id: GHOST, key: 'A', label: 'A', help: null, type: 'TEXT' as const, fill: 'MANUAL' as const, source: 'STATIC' as const, trust: null, options: [], archived: false };
      expectOk(catalog.startUnification(a, target, ctx));
      expectOk(await catalogs.save(catalog));
      trees.outbox.length = 0;
      expectErr(await setRule.execute({ actor: admin, productId, topicId: incident, fieldId: a, rule: 'REQUIRED' }), CustomFieldUnifyingError);
      expectErr(await clearRule.execute({ actor: admin, productId, topicId: incident, fieldId: a }), CustomFieldUnifyingError);
      expect(trees.outbox).toEqual([]);
    });

    it('answers a clear of a rule the topic does not fix as done, writing nothing', async () => {
      const { incident } = await plantTopics();
      const a = await addText('a');
      trees.outbox.length = 0;
      expectOk(await clearRule.execute({ actor: admin, productId, topicId: incident, fieldId: a }));
      expect(trees.outbox).toEqual([]);
    });
  });

  describe('reads', () => {
    it('lets any member of the product read the catalog and the topic rules, an empty one before the first field', async () => {
      expect(expectOk(await read.execute({ actor: memberOf(productId, 'AGENT'), productId }))).toEqual({ productId, maxActiveFields: 20, fields: [], topicRules: [] });
      const { incident } = await plantTopics();
      const a = await addText('a');
      expectOk(await setRule.execute({ actor: admin, productId, topicId: incident, fieldId: a, rule: 'REQUIRED' }));
      const view = expectOk(await read.execute({ actor: memberOf(productId, 'AGENT'), productId }));
      expect(view.fields.map((f) => f.key)).toEqual(['a']);
      expect(view.topicRules).toEqual([{ topicId: incident, fieldId: a, rule: 'REQUIRED' }]);
      expectErr(await read.execute({ actor: memberOf(OTHER_PRODUCT, 'PRODUCT_ADMIN'), productId }), ProductAdministrationNotAllowedError);
    });

    it('answers a customer the active MANUAL fields and the rules of active topics, never an archived field', async () => {
      const { incident, archived } = await plantTopics();
      const a = await addText('a', { help: 'Ayuda', sharedWithIntegrations: true });
      const gone = await addText('gone');
      expectOk(await setRule.execute({ actor: admin, productId, topicId: incident, fieldId: a, rule: 'REQUIRED' }));
      expectOk(await setRule.execute({ actor: admin, productId, topicId: incident, fieldId: gone, rule: 'HIDDEN' }));
      expectOk(await archive.execute({ actor: admin, productId, fieldId: gone }));
      const view = expectOk(await form.execute({ actor: contactOf(productId) }));
      expect(view.fields).toEqual([{ id: a, key: 'a', label: 'Label a', help: 'Ayuda', type: 'TEXT', fill: 'MANUAL', source: 'STATIC', options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, condition: null }]);
      expect(view.topics.find((t) => t.topicId === incident)?.fieldRules).toEqual([{ fieldId: a, rule: 'REQUIRED' }]);
      expect(view.topics.some((t) => t.topicId === archived)).toBe(false);
      expect(JSON.stringify(view)).not.toContain(gone);
    });

    // ADR-0143 §2: the file configuration is part of the field an admin reads and of the form a customer fills.
    it('adds and changes a FILE field with its maxFiles and accepts, and shows them to the admin and to the customer, never to another type', async () => {
      const photo = expectOk(await add.execute({ actor: admin, productId, field: { key: 'photo', label: 'Foto', type: 'FILE', maxFiles: 3, accepts: ['PDF', 'IMAGE'] } })).fieldId;
      const note = await addText('note');
      expect(expectOk(await read.execute({ actor: admin, productId })).fields.map((f) => [f.key, f.maxFiles, f.accepts])).toEqual([
        ['photo', 3, ['IMAGE', 'PDF']],
        ['note', undefined, undefined],
      ]);
      const view = expectOk(await form.execute({ actor: contactOf(productId) }));
      expect(view.fields.find((f) => f.id === photo)).toMatchObject({ type: 'FILE', maxFiles: 3, accepts: ['IMAGE', 'PDF'], options: [] });
      expect(view.fields.find((f) => f.id === note)).not.toHaveProperty('maxFiles');
      expectOk(await change.execute({ actor: admin, productId, fieldId: photo, field: { label: 'Foto', maxFiles: 5, accepts: [] } }));
      expect((await catalogs.findByProduct(productId)).unwrap().field(photo)).toMatchObject({ maxFiles: 5, accepts: [] });
      expect(catalogs.outbox.map((e) => e.type)).toEqual(['products.custom-field-added', 'products.custom-field-added', 'products.custom-field-changed']);
      const refused = expectErr(await add.execute({ actor: admin, productId, field: { key: 'bad', label: 'Mala', type: 'FILE', maxFiles: 11 } }), InvalidCustomFieldDataError);
      expect(refused.field).toBe('maxFiles');
    });

    it('answers a SUGGESTED field like a MANUAL one, a HOST field with the options of the token only, and never a CONTEXT field (§7, §8)', async () => {
      const { incident } = await plantTopics();
      const site = await addText('site', { fill: 'SUGGESTED' });
      const work = expectOk(await add.execute({ actor: admin, productId, field: { key: 'workSite', label: 'Obra', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' } })).fieldId;
      const build = await addText('appBuild', { fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false });
      expectOk(await setRule.execute({ actor: admin, productId, topicId: incident, fieldId: work, rule: 'OPTIONAL' }));
      const options = [{ value: 'prj_123', label: 'Obra Las Condes' }];

      const withOptions = expectOk(await form.execute({ actor: contactOf(productId), hostOptions: { workSite: options, appBuild: [{ value: 'x', label: 'X' }] } }));
      expect(withOptions.fields.map((f) => [f.key, f.fill, f.source, f.options])).toEqual([
        ['site', 'SUGGESTED', 'STATIC', []],
        ['workSite', 'MANUAL', 'HOST', options],
      ]);
      expect(withOptions.topics.find((t) => t.topicId === incident)?.fieldRules).toEqual([{ fieldId: work, rule: 'OPTIONAL' }]);
      expect(JSON.stringify(withOptions)).not.toContain(build);

      for (const hostOptions of [undefined, {}, { workSite: [] }, { site: options }]) {
        const without = expectOk(await form.execute({ actor: contactOf(productId), ...(hostOptions === undefined ? {} : { hostOptions }) }));
        expect(without.fields.map((f) => f.id)).toEqual([site]);
        expect(JSON.stringify(without)).not.toContain(work); // nor its topic rule
      }
    });

    it('says whether the product suggests articles before a ticket (ADR-0170 §4)', async () => {
      suggesting.add(OTHER_PRODUCT);
      expect(expectOk(await form.execute({ actor: contactOf(productId) })).suggestsArticles).toBe(false);
      suggesting.add(productId);
      expect(expectOk(await form.execute({ actor: contactOf(productId) })).suggestsArticles).toBe(true);
    });

    it('answers a customer of a product without fields or topics an empty form, and refuses agents and group customers that name no alias', async () => {
      expect(expectOk(await form.execute({ actor: contactOf(productId) }))).toEqual({ fields: [], topics: [], suggestsArticles: false });
      expectErr(await form.execute({ actor: admin }), CustomerFormNotAllowedError);
      const group: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-00000000c001', companyScope: false, groupId: '00000000-0000-7000-8000-00000000a001' };
      expectErr(await form.execute({ actor: group }), CustomerFormRequiresAliasError);
    });
  });

});
