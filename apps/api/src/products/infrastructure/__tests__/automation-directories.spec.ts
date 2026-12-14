import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-custom-field-catalog.repository.js';
import { InMemoryOrganizationCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-organization-custom-field-catalog.repository.js';
import { InMemoryProductGroupRepository } from '../../../../test/in-memory/in-memory-product-group.repository.js';
import { InMemoryProductReader } from '../../../../test/in-memory/in-memory-product.reader.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryStatusCatalogRepository } from '../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { InMemoryTagCatalogRepository } from '../../../../test/in-memory/in-memory-tag-catalog.repository.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryWorkflowRepository } from '../../../../test/in-memory/in-memory-workflow.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err } from '../../../shared/kernel/result.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { CustomFieldCatalog } from '../../domain/custom-field-catalog.js';
import type { CustomFieldDefinitionSnapshot } from '../../domain/custom-field-catalog.js';
import { OrganizationCustomFieldCatalog } from '../../domain/organization-custom-field-catalog.js';
import { CustomerIssuerTakenError } from '../../domain/product.errors.js';
import { ProductGroup } from '../../domain/product-group.js';
import { Product } from '../../domain/product.js';
import { StatusCatalog } from '../../domain/status-catalog.js';
import { TagCatalog } from '../../domain/tag-catalog.js';
import { Team } from '../../domain/team.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { Workflow } from '../../domain/workflow.js';
import { ProductsAutomationDirectory } from '../automation-directories.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const UNKNOWN = '00000000-0000-7000-8000-0000000000ff';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

/** What the automations context asks of products to check a rule's references (ADR-0085 §2, §3), answered from the real aggregates. */
describe('ProductsAutomationDirectory', () => {
  let topics: InMemoryTopicTreeRepository;
  let catalogs: InMemoryStatusCatalogRepository;
  let teams: InMemoryTeamRepository;
  let products: InMemoryProductRepository;
  let tags: InMemoryTagCatalogRepository;
  let groups: InMemoryProductGroupRepository;
  let customFields: InMemoryCustomFieldCatalogRepository;
  let organizations: InMemoryOrganizationCustomFieldCatalogRepository;
  let workflows: InMemoryWorkflowRepository;
  let directory: ProductsAutomationDirectory;

  beforeEach(() => {
    topics = new InMemoryTopicTreeRepository();
    catalogs = new InMemoryStatusCatalogRepository();
    teams = new InMemoryTeamRepository();
    products = new InMemoryProductRepository();
    tags = new InMemoryTagCatalogRepository();
    groups = new InMemoryProductGroupRepository();
    customFields = new InMemoryCustomFieldCatalogRepository();
    organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    workflows = new InMemoryWorkflowRepository();
    directory = new ProductsAutomationDirectory(topics, catalogs, teams, products, new InMemoryProductReader(products), tags, groups, customFields, organizations, workflows);
  });

  it('answers every custom field of the product, archived ones too, as a rule names it (ADR-0118 §13), and none for another product or a value that is not an id', async () => {
    const definition = (id: string, key: string, override: Partial<CustomFieldDefinitionSnapshot>): CustomFieldDefinitionSnapshot => ({
      id,
      key,
      label: 'Label an admin wrote',
      help: null,
      type: 'TEXT',
      fill: 'MANUAL',
      source: 'STATIC',
      trust: null,
      options: [],
      defaultRule: 'OPTIONAL',
      visibleToCustomer: true,
      sharedWithIntegrations: false,
      archived: false,
      condition: null,
      ...override,
    });
    const fields = [
      definition('00000000-0000-7000-8000-00000000f001', 'project', { type: 'SELECT', options: [{ value: 'obra-1', label: 'Obra Las Condes' }], archived: true }),
      definition('00000000-0000-7000-8000-00000000f002', 'workSite', { type: 'SELECT', source: 'HOST', fill: 'SUGGESTED', visibleToCustomer: false }),
      definition('00000000-0000-7000-8000-00000000f003', 'plan', { type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false }),
      definition('00000000-0000-7000-8000-00000000f004', 'modules', { type: 'MULTI_SELECT', options: [{ value: 'planos', label: 'Planos' }] }),
    ];
    expectOk(await customFields.save(CustomFieldCatalog.fromSnapshot({ id: PRODUCT, version: 0, fields })));
    expect(await directory.customFieldsOf(PRODUCT.toUpperCase())).toEqual([
      { fieldId: '00000000-0000-7000-8000-00000000f001', key: 'project', type: 'SELECT', fill: 'MANUAL', trust: null, visibleToCustomer: true, archived: true, optionValues: ['obra-1'] },
      { fieldId: '00000000-0000-7000-8000-00000000f002', key: 'workSite', type: 'SELECT', fill: 'SUGGESTED', trust: null, visibleToCustomer: false, archived: false, optionValues: null },
      { fieldId: '00000000-0000-7000-8000-00000000f003', key: 'plan', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false, archived: false, optionValues: null },
      { fieldId: '00000000-0000-7000-8000-00000000f004', key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', trust: null, visibleToCustomer: true, archived: false, optionValues: ['planos'] },
    ]);
    expect(await directory.customFieldsOf(OTHER_PRODUCT)).toEqual([]);
    expect(await directory.customFieldsOf('not-an-id')).toEqual([]);
  });

  // ADR-0120 §2, §8: an adopted field is the same field id in every product; a rule compares the options of the organization.
  it('answers an adopted field with the option values of the organization, and archived once the organization archived it', async () => {
    const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const plan = expectOk(organization.addField({ key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }] }, ctx()));
    const definition = organization.field(plan);
    if (definition === undefined) throw new Error('missing definition');
    expectOk(await organizations.save(organization));
    const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
    expectOk(catalog.adoptOrganizationField(definition, {}, ctx()));
    expectOk(await customFields.save(catalog));
    expect(await directory.customFieldsOf(PRODUCT)).toEqual([{ fieldId: plan, key: 'plan', type: 'SELECT', fill: 'MANUAL', trust: null, visibleToCustomer: true, archived: false, optionValues: ['basic', 'enterprise'] }]);
    const stored = (await organizations.findByTenant(TEST_TENANT_ID)).unwrap();
    expectOk(stored.archiveField(plan, ctx()));
    expectOk(await organizations.save(stored));
    expect((await directory.customFieldsOf(PRODUCT))[0]?.archived).toBe(true);
  });

  it('lists every product of the organization, page after page (ADR-0085 §9: the post-rollout step reconciles each one)', async () => {
    const created: string[] = [];
    for (let index = 0; index < 105; index += 1) {
      const product = expectOk(Product.create({ name: `P${String(index)}`, prefix: `P${String.fromCharCode(65 + Math.floor(index / 26))}${String.fromCharCode(65 + (index % 26))}`, timeZone: 'America/Santiago' }, ctx()));
      expectOk(await products.save(product));
      created.push(product.id);
    }
    expect([...(await directory.productIds())].sort()).toEqual(created.sort());
  });

  it('says whether an alias of a group points at the product, in any letter case, and not for another product, an unknown alias or a value that is not an id (ADR-0116 §14)', async () => {
    const group = expectOk(ProductGroup.create({ name: 'Portal' }, ctx()));
    expectOk(group.addMember(PRODUCT, ctx()));
    expectOk(group.addMember(OTHER_PRODUCT, ctx()));
    const ours = expectOk(group.addAlias({ productId: PRODUCT, topicId: UNKNOWN, label: 'Facturación' }, ctx()));
    const theirs = expectOk(group.addAlias({ productId: OTHER_PRODUCT, topicId: UNKNOWN, label: 'Soporte' }, ctx()));
    expectOk(await groups.save(group));
    expect(await directory.isAliasOf(PRODUCT.toUpperCase(), ours.toUpperCase())).toBe(true);
    expect(await directory.isAliasOf(PRODUCT, theirs)).toBe(false);
    expect(await directory.isAliasOf(PRODUCT, UNKNOWN)).toBe(false);
    expect(await directory.isAliasOf(PRODUCT, 'Facturación')).toBe(false);
  });

  it('holds the aliases a rule names by writing the groups that keep them, so a removal that read a group before conflicts on it (ADR-0116 §14)', async () => {
    const portal = expectOk(ProductGroup.create({ name: 'Portal' }, ctx()));
    expectOk(portal.addMember(PRODUCT, ctx()));
    const ours = expectOk(portal.addAlias({ productId: PRODUCT, topicId: UNKNOWN, label: 'Facturación' }, ctx()));
    expectOk(await groups.save(portal));
    const untouched = expectOk(ProductGroup.create({ name: 'Partners' }, ctx()));
    expectOk(await groups.save(untouched));
    groups.outbox.length = 0;
    const removal = (await groups.findById(portal.id)).unwrap(); // a RemoveGroupAlias that read the group before the hold
    expect(expectOk(await directory.holdAliases(PRODUCT, [ours.toUpperCase()]))).toBe(true);
    expect((await groups.findById(portal.id)).unwrap().version).toBe(2);
    expect((await groups.findById(untouched.id)).unwrap().version).toBe(1);
    expect(groups.outbox).toEqual([]);
    expectOk(removal.removeAlias(ours, ctx()));
    expectErr(await groups.save(removal), ConcurrencyError);
  });

  it('lets a refusal of a held group that is not a version conflict surface as itself, never as a conflict to retry (ADR-0116 §14)', async () => {
    const portal = expectOk(ProductGroup.create({ name: 'Portal' }, ctx()));
    expectOk(portal.addMember(PRODUCT, ctx()));
    const ours = expectOk(portal.addAlias({ productId: PRODUCT, topicId: UNKNOWN, label: 'Facturación' }, ctx()));
    expectOk(await groups.save(portal));
    const refused = new CustomerIssuerTakenError();
    groups.save = () => Promise.resolve(Err(refused));
    const failure = await directory.holdAliases(PRODUCT, [ours]).then(() => undefined, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(ConcurrencyError);
    expect((failure as Error).cause).toBe(refused);
  });

  it('answers a version conflict on a held group as the conflict the repository reported', async () => {
    const portal = expectOk(ProductGroup.create({ name: 'Portal' }, ctx()));
    expectOk(portal.addMember(PRODUCT, ctx()));
    const ours = expectOk(portal.addAlias({ productId: PRODUCT, topicId: UNKNOWN, label: 'Facturación' }, ctx()));
    expectOk(await groups.save(portal));
    const conflict = new ConcurrencyError('ProductGroup', portal.id);
    groups.save = () => Promise.resolve(Err(conflict));
    expect(expectErr(await directory.holdAliases(PRODUCT, [ours]), ConcurrencyError)).toBe(conflict);
  });

  it('holds nothing and answers false when an alias is not the product\'s: another product\'s, unknown or not an id', async () => {
    const group = expectOk(ProductGroup.create({ name: 'Portal' }, ctx()));
    expectOk(group.addMember(PRODUCT, ctx()));
    expectOk(group.addMember(OTHER_PRODUCT, ctx()));
    const ours = expectOk(group.addAlias({ productId: PRODUCT, topicId: UNKNOWN, label: 'Facturación' }, ctx()));
    const theirs = expectOk(group.addAlias({ productId: OTHER_PRODUCT, topicId: UNKNOWN, label: 'Soporte' }, ctx()));
    expectOk(await groups.save(group));
    for (const other of [theirs, UNKNOWN, 'Facturación']) expect(expectOk(await directory.holdAliases(PRODUCT, [ours, other]))).toBe(false);
    expect((await groups.findById(group.id)).unwrap().version).toBe(1);
  });

  it('says whether the product exists in the organization', async () => {
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx()));
    expectOk(await products.save(product));
    expect(await directory.productExists(product.id.toUpperCase())).toBe(true);
    expect(await directory.productExists(PRODUCT)).toBe(false);
    expect(await directory.productExists('not-an-id')).toBe(false);
  });

  it('answers the customer notices a product\'s pre-created rules start from (ADR-0085 §9), and none for a product that does not exist', async () => {
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx()));
    expectOk(await products.save(product));
    expect((await directory.customerNoticesOf(product.id)).unwrap()).toEqual({ customerLanguage: 'es', acknowledgement: null, escalationNotice: null });

    const saved = (await products.findById(product.id)).unwrap();
    expectOk(saved.configureReplySettings({ ...saved.replySettings, customerLanguage: 'en' }, ctx()));
    expectOk(saved.configureAcknowledgement({ enabled: true, template: 'Ticket {{ticket.number}}' }, ctx()));
    expectOk(await products.save(saved));
    expect((await directory.customerNoticesOf(product.id.toUpperCase())).unwrap()).toEqual({ customerLanguage: 'en', acknowledgement: { enabled: true, template: 'Ticket {{ticket.number}}' }, escalationNotice: null });
    expect((await directory.customerNoticesOf(PRODUCT)).isNone()).toBe(true);
    expect((await directory.customerNoticesOf('not-an-id')).isNone()).toBe(true);
  });

  it('answers a tag of the catalog of the product with whether it is active, and none of another product or a value that is not an id (ADR-0091 §5)', async () => {
    const catalog = expectOk(TagCatalog.open(PRODUCT));
    const active = expectOk(catalog.addTag({ name: 'Churn', color: null }, ctx()));
    const archived = expectOk(catalog.addTag({ name: 'Viejo', color: null }, ctx()));
    expectOk(catalog.archiveTag(archived, ctx()));
    expectOk(await tags.save(catalog));
    expect((await directory.tagOf(PRODUCT, active.toUpperCase())).unwrap()).toEqual({ active: true });
    expect((await directory.tagOf(PRODUCT, archived)).unwrap()).toEqual({ active: false });
    expect((await directory.tagOf(OTHER_PRODUCT, active)).isNone()).toBe(true);
    expect((await directory.tagOf(PRODUCT, UNKNOWN)).isNone()).toBe(true);
    expect((await directory.tagOf(PRODUCT, 'churn')).isNone()).toBe(true);
  });

  it('answers a topic of the product with whether it is active, and none of another product or a value that is not an id', async () => {
    const tree = expectOk(TopicTree.plant(PRODUCT));
    const active = expectOk(tree.addTopic({ name: 'Acceso', parentTopicId: null }, ctx()));
    const archived = expectOk(tree.addTopic({ name: 'Viejo', parentTopicId: null }, ctx()));
    expectOk(tree.archiveTopic(archived, ctx()));
    expectOk(await topics.save(tree));
    expect((await directory.topicOf(PRODUCT, active.toUpperCase())).unwrap()).toEqual({ active: true });
    expect((await directory.topicOf(PRODUCT, archived)).unwrap()).toEqual({ active: false });
    expect((await directory.topicOf(OTHER_PRODUCT, active)).isNone()).toBe(true);
    expect((await directory.topicOf(PRODUCT, UNKNOWN)).isNone()).toBe(true);
    expect((await directory.topicOf(PRODUCT, 'acceso')).isNone()).toBe(true);
  });

  it('answers a status of the product with its category and whether it is active, and none of another product', async () => {
    const { catalog, ids } = StatusCatalog.seed(PRODUCT, ctx());
    const archived = expectOk(catalog.addStatus({ name: 'En análisis', category: 'OPEN' }, ctx()));
    expectOk(catalog.archiveStatus(archived, ctx()));
    expectOk(await catalogs.save(catalog));
    expect((await directory.statusOf(PRODUCT, ids.SOLVED)).unwrap()).toEqual({ category: 'SOLVED', active: true });
    expect((await directory.statusOf(PRODUCT, archived)).unwrap()).toEqual({ category: 'OPEN', active: false });
    expect((await directory.statusOf(OTHER_PRODUCT, ids.SOLVED)).isNone()).toBe(true);
    expect((await directory.statusOf(PRODUCT, UNKNOWN)).isNone()).toBe(true);
    expect((await directory.statusOf(PRODUCT, 'Resuelto')).isNone()).toBe(true);
  });

  it('answers the current version of the flow of the product as a status action reads it (ADR-0144 §3), and none for a product without one', async () => {
    const { catalog, ids } = StatusCatalog.seed(PRODUCT, ctx());
    const archived = expectOk(catalog.addStatus({ name: 'En análisis', category: 'OPEN' }, ctx()));
    const first = Workflow.seedDefault(PRODUCT, ids, catalog, ctx());
    expectOk(await workflows.save(first));
    const edges = [{ fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS }, { fromStatusId: ids.NEW, toStatusId: ids.CLOSED, conditions: { assigneeOnly: true } }, { fromStatusId: ids.NEW, toStatusId: archived }];
    expectOk(await workflows.save(expectOk(Workflow.publish({ productId: PRODUCT, basedOn: 1, transitions: edges }, catalog, ctx()))));
    expectOk(catalog.archiveStatus(archived, ctx()));
    expectOk(await catalogs.save(catalog));

    const flow = (await directory.flowOf(PRODUCT.toUpperCase())).unwrap();
    expect(flow.startStatusId).toBe(ids.NEW);
    expect(flow.statuses).toContainEqual({ statusId: ids.IN_PROGRESS, category: 'OPEN' });
    expect(flow.statuses).toContainEqual({ statusId: archived, category: 'OPEN' });
    expect(flow.transitions).toEqual([
      { fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS, asksWhoMoves: false },
      { fromStatusId: ids.NEW, toStatusId: ids.CLOSED, asksWhoMoves: true },
      // the edge to the archived status is not available to a ticket (ADR-0027), so it is none here
    ]);
    expect((await directory.flowOf(OTHER_PRODUCT)).isNone()).toBe(true);
    expect((await directory.flowOf('acceso')).isNone()).toBe(true);
  });

  it('says whether a team is of the product', async () => {
    const team = expectOk(Team.create({ productId: PRODUCT, name: 'Mesa', level: 1 }, ctx()));
    expectOk(await teams.save(team));
    expect(await directory.isTeamOf(PRODUCT, team.id.toUpperCase())).toBe(true);
    expect(await directory.isTeamOf(OTHER_PRODUCT, team.id)).toBe(false);
    expect(await directory.isTeamOf(PRODUCT, 'mesa')).toBe(false);
  });
});
