import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-custom-field-catalog.repository.js';
import { InMemoryOrganizationCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-organization-custom-field-catalog.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryStatusCatalogRepository } from '../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryWorkflowRepository } from '../../../../test/in-memory/in-memory-workflow.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_SATISFACTION_SURVEY_SETTINGS } from '../../../shared/kernel/satisfaction-survey-settings.js';
import { ProductReadiness } from '../../application/product-readiness.js';
import { CustomFieldCatalog } from '../../domain/custom-field-catalog.js';
import type { CustomFieldDefinitionSnapshot } from '../../domain/custom-field-catalog.js';
import { OrganizationCustomFieldCatalog } from '../../domain/organization-custom-field-catalog.js';
import { Product } from '../../domain/product.js';
import { StatusCatalog } from '../../domain/status-catalog.js';
import { Team } from '../../domain/team.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { TransitionValidator, Workflow } from '../../domain/workflow.js';
import { ProductsActivityDirectory, ProductsCustomFieldFormDirectory, ProductsImportTeamDirectory, ProductsInternalRequestTargetDirectory, ProductsIntakeDirectory, ProductsReplySettingsDirectory, ProductsStatusDirectory, ProductsTeamDirectory, ProductsTopicDirectory, ProductsWorkflowDirectory, ProductsWorkflowMigrationDirectory } from '../ticketing-directories.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const ADA = '00000000-0000-7000-8000-00000000a001';
const GRACE = '00000000-0000-7000-8000-00000000a002';
const GHOST = 'ffffffff-ffff-7fff-8fff-ffffffffffff';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

/** What the ticketing context asks of products (the ports of `ticketing/application/ports`), answered from the real aggregates over in-memory stores. */
describe('what the products context offers ticketing', () => {
  let products: InMemoryProductRepository;
  let teams: InMemoryTeamRepository;
  let catalogs: InMemoryStatusCatalogRepository;
  let workflows: InMemoryWorkflowRepository;
  let topics: InMemoryTopicTreeRepository;

  beforeEach(() => {
    products = new InMemoryProductRepository();
    teams = new InMemoryTeamRepository();
    catalogs = new InMemoryStatusCatalogRepository();
    workflows = new InMemoryWorkflowRepository();
    topics = new InMemoryTopicTreeRepository();
  });

  /** A product as `CreateProduct` leaves it (eight statuses, workflow version 1), with its level-1 team unless told otherwise. */
  const seedProduct = async (options: { helpDesk?: boolean; active?: boolean; prefix?: string; catalog?: boolean; workflow?: boolean } = {}) => {
    const created = expectOk(Product.create({ name: 'iBuilder', prefix: options.prefix ?? 'IBU', timeZone: 'America/Santiago' }, ctx()));
    const product = options.active === false ? Product.fromSnapshot({ ...created.toSnapshot(), active: false }) : created;
    expectOk(await products.save(product));
    const { catalog, ids } = StatusCatalog.seed(product.id, ctx());
    if (options.catalog !== false) expectOk(await catalogs.save(catalog));
    if (options.workflow !== false) expectOk(await workflows.save(Workflow.seedDefault(product.id, ids, catalog, ctx())));
    let helpDeskId: string | undefined;
    if (options.helpDesk !== false) {
      const helpDesk = expectOk(Team.create({ productId: product.id, name: 'Mesa de ayuda', level: 1 }, ctx()));
      expectOk(helpDesk.addMember(ADA, ctx()));
      expectOk(await teams.save(helpDesk));
      helpDeskId = helpDesk.id;
    }
    return { productId: product.id, ids, catalog, helpDeskId };
  };

  describe('ProductsIntakeDirectory (OpenTicket: is the product ready, who owns its tickets, where they start)', () => {
    const directory = () => new ProductsIntakeDirectory(new ProductReadiness(products, teams), products, catalogs, workflows);

    it('answers the prefix, the level-1 team, the default NEW status and the current workflow version of a product that takes tickets', async () => {
      const { productId, ids, helpDeskId } = await seedProduct();
      expect((await directory().intakeFor(productId)).unwrap()).toEqual({ productId, prefix: 'IBU', ownerTeamId: helpDeskId, statusId: ids.NEW, workflowVersion: 1 });
    });

    it('follows the product: the default NEW status an admin chose, and the workflow version published last', async () => {
      const { productId, catalog } = await seedProduct();
      const stored = (await catalogs.findByProduct(productId)).unwrap();
      const other = expectOk(stored.addStatus({ name: 'Recibido', category: 'NEW' }, ctx()));
      expectOk(stored.setDefaultNewStatus(other, ctx()));
      expectOk(await catalogs.save(stored));
      const v1 = (await workflows.findCurrent(productId)).unwrap().toSnapshot();
      expectOk(await workflows.save(Workflow.fromSnapshot({ ...v1, id: ctx().nextId(), number: 2, version: 0 })));
      expect(catalog.productId).toBe(productId);
      expect((await directory().intakeFor(productId)).unwrap()).toMatchObject({ statusId: other, workflowVersion: 2 });
    });

    it('finds the product whatever the letter case of its id, and answers the canonical id', async () => {
      const { productId } = await seedProduct();
      expect((await directory().intakeFor(productId.toUpperCase())).unwrap().productId).toBe(productId);
    });

    it.each([
      ['a product without its level-1 team (ADR-0020)', { helpDesk: false }],
      ['an inactive product', { active: false }],
      ['a product without statuses (it did not come out of CreateProduct)', { catalog: false }],
      ['a product without a workflow', { workflow: false }],
    ])('answers None for %s: it takes no tickets', async (_, options) => {
      const { productId } = await seedProduct(options);
      expect((await directory().intakeFor(productId)).isNone()).toBe(true);
    });

    it('answers None for a product that does not exist and, without asking the store, for an id that is not one', async () => {
      expect((await directory().intakeFor(GHOST)).isNone()).toBe(true);
      products.findById = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect((await directory().intakeFor('not-a-uuid')).isNone()).toBe(true);
    });
  });

  describe('ProductsActivityDirectory (ReceiveEmail: mail never joins a ticket of an inactive product, ADR-0115 §4)', () => {
    const directory = () => new ProductsActivityDirectory(products);

    it('answers a product its organization deactivated as inactive', async () => {
      const { productId } = await seedProduct({ active: false });
      expect(await directory().isInactive(productId)).toBe(true);
    });

    it('answers an active product as not inactive', async () => {
      const { productId } = await seedProduct();
      expect(await directory().isInactive(productId)).toBe(false);
    });

    it('answers an unknown product, or an id that is not one, as not inactive: it is no product at all', async () => {
      expect(await directory().isInactive(GHOST)).toBe(false);
      expect(await directory().isInactive('acme')).toBe(false);
    });

    it('finds a product by an id written in upper case', async () => {
      const { productId } = await seedProduct({ active: false });
      expect(await directory().isInactive(productId.toUpperCase())).toBe(true);
    });
  });

  describe('ProductsTopicDirectory (OpenTicket: a topic of a ticket is an active topic of its product)', () => {
    const topic = async (productId: string, archived = false, parentTopicId: string | null = null) => {
      const found = await topics.findByProduct(productId);
      const tree = found.isSome() ? found.unwrap() : expectOk(TopicTree.plant(productId));
      const id = expectOk(tree.addTopic({ name: `Tema ${ctx().nextId()}`, parentTopicId }, ctx()));
      if (archived) expectOk(tree.archiveTopic(id, ctx()));
      expectOk(await topics.save(tree));
      return id;
    };

    it('says yes for an active topic of THE product, and no for an archived one, another product\'s, an unknown one and an id that is not one', async () => {
      const { productId } = await seedProduct();
      const other = await seedProduct({ prefix: 'OTH' });
      const directory = new ProductsTopicDirectory(topics);
      expect(await directory.isActiveTopicOf(productId, await topic(productId))).toBe(true);
      expect(await directory.isActiveTopicOf(productId, await topic(productId, true))).toBe(false);
      expect(await directory.isActiveTopicOf(productId, await topic(other.productId))).toBe(false); // valid and active, but of another product
      expect(await directory.isActiveTopicOf(productId, GHOST)).toBe(false);
      topics.findByProduct = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect(await directory.isActiveTopicOf('ibu', GHOST)).toBe(false);
      expect(await directory.isActiveTopicOf(productId, 'billing')).toBe(false);
    });

    it('says yes for an active topic at any level of the tree: any node can be a ticket\'s topic (ADR-0042)', async () => {
      const { productId } = await seedProduct();
      const root = await topic(productId);
      const child = await topic(productId, false, root);
      const grandchild = await topic(productId, false, child);
      const directory = new ProductsTopicDirectory(topics);
      expect([await directory.isActiveTopicOf(productId, root), await directory.isActiveTopicOf(productId, child), await directory.isActiveTopicOf(productId, grandchild)]).toEqual([true, true, true]);
    });

    it('answers the subtree of a topic, itself first and archived subtopics included, and nothing for an unknown topic or an id that is not one (ADR-0042)', async () => {
      const { productId } = await seedProduct();
      const root = await topic(productId);
      const child = await topic(productId, false, root);
      const archived = await topic(productId, true, child);
      const sibling = await topic(productId);
      const directory = new ProductsTopicDirectory(topics);
      expect(await directory.subtreeOf(root.toUpperCase())).toEqual([root, child, archived]);
      expect(await directory.subtreeOf(sibling)).toEqual([sibling]);
      expect(await directory.subtreeOf(GHOST)).toEqual([]);
      topics.findByTopic = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect(await directory.subtreeOf('billing')).toEqual([]);
    });

    it('finds the topic whatever the letter case of its id and of the product\'s', async () => {
      const { productId } = await seedProduct();
      const id = await topic(productId);
      expect(await new ProductsTopicDirectory(topics).isActiveTopicOf(productId.toUpperCase(), id.toUpperCase())).toBe(true);
    });
  });

  describe('ProductsStatusDirectory (the category of a status: what the rules about a ticket work on)', () => {
    it('answers the category of a status of the product, archived ones included, and None for a status of another product, an unknown one or a product without statuses', async () => {
      const { productId, ids } = await seedProduct();
      const stored = (await catalogs.findByProduct(productId)).unwrap();
      const extra = expectOk(stored.addStatus({ name: 'Extra', category: 'OPEN' }, ctx()));
      expectOk(stored.archiveStatus(extra, ctx()));
      expectOk(await catalogs.save(stored));
      const other = await seedProduct({ prefix: 'OTH' });
      const directory = new ProductsStatusDirectory(catalogs);
      expect((await directory.categoryOf(productId, ids.SOLVED)).unwrap()).toBe('SOLVED');
      expect((await directory.categoryOf(productId, ids.CLOSED)).unwrap()).toBe('CLOSED');
      expect((await directory.categoryOf(productId, extra)).unwrap()).toBe('OPEN'); // archived: a ticket may still be in it
      expect((await directory.categoryOf(productId, other.ids.SOLVED)).isNone()).toBe(true); // a status of another product is not this product's
      expect((await directory.categoryOf(productId, GHOST)).isNone()).toBe(true);
      expect((await directory.categoryOf(GHOST, ids.SOLVED)).isNone()).toBe(true);
    });

    it('answers None, without asking the store, for ids that are not ids; and finds the status whatever the letter case', async () => {
      const { productId, ids } = await seedProduct();
      const directory = new ProductsStatusDirectory(catalogs);
      expect((await directory.categoryOf(productId.toUpperCase(), ids.NEW.toUpperCase())).unwrap()).toBe('NEW');
      catalogs.findByProduct = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect((await directory.categoryOf('not-a-uuid', ids.NEW)).isNone()).toBe(true);
      expect((await directory.categoryOf(productId, 'nuevo')).isNone()).toBe(true);
    });
  });

  // ADR-0053 §7: the statuses only the escalations move a ticket into, found by their ROLE and never by name: the customer reads them as OPEN.
  describe('ProductsStatusDirectory.escalationStatusIdsOf (what the customer views read as OPEN)', () => {
    it('answers the statuses that hold the INTERNAL_REVIEW and PENDING_COMMUNICATION roles, whatever they are called, and none for an unknown product', async () => {
      const { productId, ids } = await seedProduct();
      const stored = (await catalogs.findByProduct(productId)).unwrap();
      expectOk(stored.renameStatus(ids.INTERNAL_REVIEW, 'Escalado', ctx()));
      expectOk(await catalogs.save(stored));
      const directory = new ProductsStatusDirectory(catalogs);
      expect([...(await directory.escalationStatusIdsOf(productId.toUpperCase()))].sort()).toEqual([ids.INTERNAL_REVIEW, ids.PENDING_COMMUNICATION].sort());
      expect(await directory.escalationStatusIdsOf(GHOST)).toEqual([]);
      expect(await directory.escalationStatusIdsOf('not-a-uuid')).toEqual([]);
    });
  });

  // ADR-0055 §5: where the escalations move a ticket, found by ROLE (golden rule 5), with the category the ticket will keep.
  describe('ProductsStatusDirectory.internalReviewStatusOf / pendingCommunicationStatusOf (the escalation sync)', () => {
    it('answers the holders of the INTERNAL_REVIEW and PENDING_COMMUNICATION roles with their categories, whatever they are called', async () => {
      const { productId, ids } = await seedProduct();
      const stored = (await catalogs.findByProduct(productId)).unwrap();
      expectOk(stored.renameStatus(ids.INTERNAL_REVIEW, 'Escalado', ctx()));
      expectOk(await catalogs.save(stored));
      const directory = new ProductsStatusDirectory(catalogs);
      expect((await directory.internalReviewStatusOf(productId.toUpperCase())).unwrap()).toEqual({ statusId: ids.INTERNAL_REVIEW, statusCategory: 'ON_HOLD' });
      expect((await directory.pendingCommunicationStatusOf(productId)).unwrap()).toEqual({ statusId: ids.PENDING_COMMUNICATION, statusCategory: 'OPEN' });
    });

    // ADR-0125 §4: the turn of an escalation or internal request that waits for the help desk.
    it('answers the holder of the INFORMATION_REQUESTED role with its category, whatever it is called', async () => {
      const { productId, ids } = await seedProduct();
      const stored = (await catalogs.findByProduct(productId)).unwrap();
      expectOk(stored.renameStatus(ids.INFORMATION_REQUESTED, 'Te preguntaron', ctx()));
      expectOk(await catalogs.save(stored));
      const directory = new ProductsStatusDirectory(catalogs);
      expect((await directory.informationRequestedStatusOf(productId.toUpperCase())).unwrap()).toEqual({ statusId: ids.INFORMATION_REQUESTED, statusCategory: 'OPEN' });
    });

    it('answers None for a product without statuses, an unknown one and ids that are not ids', async () => {
      const bare = await seedProduct({ prefix: 'BAR', catalog: false });
      const directory = new ProductsStatusDirectory(catalogs);
      for (const productId of [bare.productId, GHOST, 'not-a-uuid']) {
        expect((await directory.internalReviewStatusOf(productId)).isNone()).toBe(true);
        expect((await directory.pendingCommunicationStatusOf(productId)).isNone()).toBe(true);
        expect((await directory.informationRequestedStatusOf(productId)).isNone()).toBe(true);
      }
    });
  });

  // ADR-0035: the status a customer message reopens a SOLVED ticket into is found by its ROLE (golden rule 5), with the category the ticket will keep.
  describe('ProductsStatusDirectory.reopenStatusOf (AddCustomerMessage: where a SOLVED ticket goes back to)', () => {
    it('answers the status that holds the REOPEN role and its category, whatever it is called', async () => {
      const { productId, ids } = await seedProduct();
      const directory = new ProductsStatusDirectory(catalogs);
      expect((await directory.reopenStatusOf(productId)).unwrap()).toEqual({ statusId: ids.IN_PROGRESS, statusCategory: 'OPEN' });
      const stored = (await catalogs.findByProduct(productId)).unwrap();
      expectOk(stored.renameStatus(ids.IN_PROGRESS, 'Reabierto', ctx()));
      expectOk(await catalogs.save(stored));
      expect((await directory.reopenStatusOf(productId)).unwrap().statusId).toBe(ids.IN_PROGRESS);
    });

    it('answers the status of THE product, and None for another product, a product without statuses and ids that are not ids, without asking the store', async () => {
      const { productId } = await seedProduct();
      const other = await seedProduct({ prefix: 'OTH' });
      const bare = await seedProduct({ prefix: 'BAR', catalog: false });
      const directory = new ProductsStatusDirectory(catalogs);
      expect((await directory.reopenStatusOf(other.productId)).unwrap().statusId).toBe(other.ids.IN_PROGRESS);
      expect((await directory.reopenStatusOf(productId)).unwrap().statusId).not.toBe(other.ids.IN_PROGRESS);
      expect((await directory.reopenStatusOf(bare.productId)).isNone()).toBe(true);
      expect((await directory.reopenStatusOf(GHOST)).isNone()).toBe(true);
      expect((await directory.reopenStatusOf(productId.toUpperCase())).isSome()).toBe(true);
      catalogs.findByProduct = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect((await directory.reopenStatusOf('not-a-uuid')).isNone()).toBe(true);
    });
  });

  // P18: the status a delivered reply puts a ticket in, with the category the ticket will keep.
  describe('ProductsStatusDirectory.waitingCustomerStatusOf (ApplyReplyDeliveredEffects: where a ticket waits for its customer)', () => {
    it('answers the earliest active WAITING_CUSTOMER status of THE product, and None for a product without statuses and ids that are not ids', async () => {
      const { productId, ids } = await seedProduct();
      const other = await seedProduct({ prefix: 'OTH' });
      const bare = await seedProduct({ prefix: 'BAR', catalog: false });
      const directory = new ProductsStatusDirectory(catalogs);
      expect((await directory.waitingCustomerStatusOf(productId)).unwrap()).toEqual({ statusId: ids.WAITING_CUSTOMER, statusCategory: 'WAITING_CUSTOMER' });
      expect((await directory.waitingCustomerStatusOf(other.productId)).unwrap().statusId).toBe(other.ids.WAITING_CUSTOMER);
      expect((await directory.waitingCustomerStatusOf(bare.productId)).isNone()).toBe(true);
      expect((await directory.waitingCustomerStatusOf(GHOST)).isNone()).toBe(true);
      catalogs.findByProduct = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect((await directory.waitingCustomerStatusOf('not-a-uuid')).isNone()).toBe(true);
    });
  });

  describe('ProductsStatusDirectory.isActive (RestoreDiscardedTicket: the status a discarded ticket had still takes tickets)', () => {
    it('is true for an active status of the product, and false for an archived one, one of another product, an unknown one and ids that are not ids', async () => {
      const { productId, ids } = await seedProduct();
      const stored = (await catalogs.findByProduct(productId)).unwrap();
      const extra = expectOk(stored.addStatus({ name: 'Extra', category: 'OPEN' }, ctx()));
      expectOk(stored.archiveStatus(extra, ctx()));
      expectOk(await catalogs.save(stored));
      const other = await seedProduct({ prefix: 'OTH' });
      const directory = new ProductsStatusDirectory(catalogs);
      expect(await directory.isActive(productId, ids.NEW)).toBe(true);
      expect(await directory.isActive(productId.toUpperCase(), ids.NEW.toUpperCase())).toBe(true);
      expect(await directory.isActive(productId, extra)).toBe(false); // archived: it takes no new tickets
      expect(await directory.isActive(productId, other.ids.NEW)).toBe(false);
      expect(await directory.isActive(productId, GHOST)).toBe(false);
      catalogs.findByProduct = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect(await directory.isActive('not-a-uuid', ids.NEW)).toBe(false);
      expect(await directory.isActive(productId, 'nuevo')).toBe(false);
    });
  });

  // ADR-0064 §5: the columns the board counts when it names none: every status of the product, archived ones too (a ticket may still sit in one).
  describe('ProductsStatusDirectory.statusIdsOf (the counts of the board)', () => {
    it('answers every status of the product in the catalog\'s order, archived ones included, and none for another product, an unknown one or an id that is not one', async () => {
      const { productId } = await seedProduct();
      const stored = (await catalogs.findByProduct(productId)).unwrap();
      const extra = expectOk(stored.addStatus({ name: 'Extra', category: 'OPEN' }, ctx()));
      expectOk(stored.archiveStatus(extra, ctx()));
      expectOk(await catalogs.save(stored));
      const other = await seedProduct({ prefix: 'OTH' });
      const directory = new ProductsStatusDirectory(catalogs);
      const all = (await catalogs.findByProduct(productId)).unwrap().toSnapshot().statuses.map((status) => status.id);
      expect(await directory.statusIdsOf(productId.toUpperCase())).toEqual(all);
      expect(all).toContain(extra);
      expect(await directory.statusIdsOf(productId)).not.toContain(other.ids.NEW);
      expect(await directory.statusIdsOf(GHOST)).toEqual([]);
      catalogs.findByProduct = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect(await directory.statusIdsOf('not-a-uuid')).toEqual([]);
    });
  });

  describe('ProductsWorkflowMigrationDirectory (ADR-0142: the current version and what each status is for a pass of tickets)', () => {
    const directory = () => new ProductsWorkflowMigrationDirectory(workflows, catalogs);

    it('answers the current version and, per status, its category, whether it is archived and whether it has a way out: an edge that leaves it, or a sync role', async () => {
      const { productId, ids, catalog } = await seedProduct();
      // Version 2 has two edges only, from NEW and from IN_PROGRESS to WAITING_CUSTOMER. The statuses without a sync role that nothing leaves from have no way out; the holders of a sync role always do.
      expectOk(await workflows.save(expectOk(Workflow.publish({ productId, basedOn: 1, transitions: [{ fromStatusId: ids.NEW, toStatusId: ids.WAITING_CUSTOMER }, { fromStatusId: ids.IN_PROGRESS, toStatusId: ids.WAITING_CUSTOMER }] }, catalog, ctx()))));

      const source = (await directory().sourceOf(productId)).unwrap();

      expect(source.currentVersion).toBe(2);
      const of = (statusId: string) => source.statuses.find((status) => status.statusId === statusId);
      expect(of(ids.NEW)).toEqual({ statusId: ids.NEW, category: 'NEW', archived: false, hasExit: true });
      expect(of(ids.IN_PROGRESS)).toMatchObject({ hasExit: true });
      const statuses = (await catalogs.findByProduct(productId)).unwrap().toSnapshot().statuses;
      const [synced, plain] = [statuses.filter((status) => status.syncRole !== null), statuses.filter((status) => status.syncRole === null && status.id !== ids.NEW && status.id !== ids.IN_PROGRESS)];
      expect(synced.length).toBeGreaterThan(0);
      expect(plain.length).toBeGreaterThan(0);
      for (const status of synced) expect(of(status.id)?.hasExit).toBe(true);
      for (const status of plain) expect(of(status.id)).toMatchObject({ category: status.category, archived: false, hasExit: false });
      expect(source.statuses).toHaveLength((await catalogs.findByProduct(productId)).unwrap().toSnapshot().statuses.length);
    });

    it('says archived for an archived status, which stays in the answer', async () => {
      const { productId } = await seedProduct();
      const stored = (await catalogs.findByProduct(productId)).unwrap();
      const extra = expectOk(stored.addStatus({ name: 'Viejo', category: 'OPEN' }, ctx()));
      expectOk(stored.archiveStatus(extra, ctx()));
      expectOk(await catalogs.save(stored));
      expect((await directory().sourceOf(productId)).unwrap().statuses.find((status) => status.statusId === extra)).toMatchObject({ archived: true });
    });

    it('answers None for an unknown product, one without its catalog or workflow, and a value that is not an id', async () => {
      const noWorkflow = await seedProduct({ workflow: false });
      const noCatalog = await seedProduct({ catalog: false, prefix: 'ABC' });
      expect((await directory().sourceOf(GHOST)).isNone()).toBe(true);
      expect((await directory().sourceOf(noWorkflow.productId)).isNone()).toBe(true);
      expect((await directory().sourceOf(noCatalog.productId)).isNone()).toBe(true);
      expect((await directory().sourceOf('not-a-uuid')).isNone()).toBe(true);
    });
  });

  describe('ProductsWorkflowDirectory (TransitionTicket: the edge of the version a ticket runs on)', () => {
    const directory = () => new ProductsWorkflowDirectory(workflows, catalogs);
    const noConditions = { minimumRole: null, assigneeOnly: false, teamIds: [] };

    it('answers the edge with the category of its target, its conditions and its validators, as the version published them', async () => {
      const { productId, ids } = await seedProduct();
      expect((await directory().transitionOf(productId, 1, ids.NEW, ids.IN_PROGRESS)).unwrap()).toEqual({
        fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS, toCategory: 'OPEN', toArchived: false, conditions: noConditions, validators: [],
      });
      expect((await directory().transitionOf(productId, 1, ids.IN_PROGRESS, ids.SOLVED)).unwrap()).toMatchObject({ toCategory: 'SOLVED', validators: ['NO_OPEN_ESCALATIONS'] }); // golden rule 6
    });

    it('answers the conditions an admin published: a role, only the assignee, some teams', async () => {
      const { productId, ids, catalog } = await seedProduct();
      const team = '00000000-0000-7000-8000-0000000000dd';
      const conditions = { minimumRole: 'SUPERVISOR' as const, assigneeOnly: true, teamIds: [team] };
      const v2 = expectOk(Workflow.publish({ productId, basedOn: 1, transitions: [{ fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS, conditions }] }, catalog, ctx()));
      expectOk(await workflows.save(v2));
      expect((await directory().transitionOf(productId, 2, ids.NEW, ids.IN_PROGRESS)).unwrap().conditions).toEqual(conditions);
    });

    it('answers the version it is asked, not the current one: a ticket keeps working on the version it was opened on', async () => {
      const { productId, ids, catalog } = await seedProduct();
      // A version references the status with the REOPEN role (ADR-0035): "En progreso" is the origin of the second edge.
      expectOk(await workflows.save(expectOk(Workflow.publish({ productId, basedOn: 1, transitions: [{ fromStatusId: ids.NEW, toStatusId: ids.WAITING_CUSTOMER }, { fromStatusId: ids.IN_PROGRESS, toStatusId: ids.WAITING_CUSTOMER }] }, catalog, ctx()))));
      expect((await directory().transitionOf(productId, 2, ids.NEW, ids.WAITING_CUSTOMER)).isSome()).toBe(true);
      expect((await directory().transitionOf(productId, 1, ids.NEW, ids.WAITING_CUSTOMER)).isNone()).toBe(true); // version 1 never had it
      expect((await directory().transitionOf(productId, 2, ids.NEW, ids.IN_PROGRESS)).isNone()).toBe(true); // and version 2 dropped this one
    });

    // ADR-0027: archiving a status does not rewrite the versions already published, so a version can lead to an archived status.
    it('says that the target was archived since the version was published, and still answers the edges out of an archived status', async () => {
      const { productId, ids } = await seedProduct();
      // Each step is a use case's: a read, a change, a save. The status is in the store when the version points at it, and is archived by a second read.
      const adding = (await catalogs.findByProduct(productId)).unwrap();
      const extra = expectOk(adding.addStatus({ name: 'Extra', category: 'OPEN' }, ctx()));
      expectOk(await catalogs.save(adding));
      const published = (await catalogs.findByProduct(productId)).unwrap();
      expectOk(await workflows.save(expectOk(Workflow.publish({ productId, basedOn: 1, transitions: [{ fromStatusId: ids.NEW, toStatusId: extra }, { fromStatusId: extra, toStatusId: ids.IN_PROGRESS }] }, published, ctx()))));
      const archiving = (await catalogs.findByProduct(productId)).unwrap();
      expectOk(archiving.archiveStatus(extra, ctx()));
      expectOk(await catalogs.save(archiving));
      expect((await directory().transitionOf(productId, 2, ids.NEW, extra)).unwrap()).toMatchObject({ toCategory: 'OPEN', toArchived: true });
      expect((await directory().transitionOf(productId, 2, extra, ids.IN_PROGRESS)).unwrap()).toMatchObject({ toArchived: false });
    });

    it('answers None for an edge the version does not have, for a status of another product, and for ids that are not ids, without asking the store', async () => {
      const { productId, ids } = await seedProduct();
      const other = await seedProduct({ prefix: 'OTH' });
      expect((await directory().transitionOf(productId, 1, ids.NEW, ids.SOLVED)).isNone()).toBe(true);
      expect((await directory().transitionOf(productId, 1, ids.NEW, other.ids.IN_PROGRESS)).isNone()).toBe(true);
      workflows.findVersion = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect((await directory().transitionOf('not-a-uuid', 1, ids.NEW, ids.IN_PROGRESS)).isNone()).toBe(true);
      expect((await directory().transitionOf(productId, 1, 'nuevo', ids.IN_PROGRESS)).isNone()).toBe(true);
    });

    it('finds the edge whatever the letter case of the ids', async () => {
      const { productId, ids } = await seedProduct();
      expect((await directory().transitionOf(productId.toUpperCase(), 1, ids.NEW.toUpperCase(), ids.IN_PROGRESS.toUpperCase())).unwrap().toStatusId).toBe(ids.IN_PROGRESS);
    });

    // A ticket runs on a version that exists and in a product that has its statuses: if they are not there, storage is not what we wrote.
    it('treats a version that does not exist, and a product without statuses, as faults: a ticket cannot run on them', async () => {
      const { productId, ids } = await seedProduct();
      await expect(directory().transitionOf(productId, 9, ids.NEW, ids.IN_PROGRESS)).rejects.toThrow(/workflow version/);
      const bare = await seedProduct({ prefix: 'BAR', catalog: false });
      await expect(directory().transitionOf(bare.productId, 1, bare.ids.NEW, bare.ids.IN_PROGRESS)).rejects.toThrow(/statuses/);
    });

    // ADR-0035: a ticket runs on one version, and the status a customer message reopens it into may not be in that version (a version published before
    // the rule). Ticketing reopens it anyway and reports it, so it asks.
    describe('referencesStatus (does the version a ticket runs on know the status it is reopened into?)', () => {
      /** A version as one published before the rule: `Workflow.publish` refuses it now, so it is stored as a snapshot. */
      const legacyVersion = async (productId: string, ids: Record<string, string>) => {
        const v1 = (await workflows.findCurrent(productId)).unwrap().toSnapshot();
        const transitions = [{ fromStatusId: ids.NEW as string, toStatusId: ids.WAITING_CUSTOMER as string, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] }, validators: [] }];
        expectOk(await workflows.save(Workflow.fromSnapshot({ ...v1, id: ctx().nextId(), number: 2, version: 0, transitions })));
      };

      it('says whether the version has an edge from or to the status, as the version published it', async () => {
        const { productId, ids } = await seedProduct();
        await legacyVersion(productId, ids);
        expect(await directory().referencesStatus(productId, 1, ids.IN_PROGRESS)).toBe(true);
        expect(await directory().referencesStatus(productId, 1, ids.CLOSED)).toBe(true);
        expect(await directory().referencesStatus(productId, 2, ids.IN_PROGRESS)).toBe(false);
        expect(await directory().referencesStatus(productId, 2, ids.WAITING_CUSTOMER)).toBe(true); // the target of its only edge
      });

      it('says no for a status of another product and for ids that are not ids, without asking the store, and finds it whatever the letter case', async () => {
        const { productId, ids } = await seedProduct();
        const other = await seedProduct({ prefix: 'OTH' });
        expect(await directory().referencesStatus(productId, 1, other.ids.IN_PROGRESS)).toBe(false);
        expect(await directory().referencesStatus(productId.toUpperCase(), 1, ids.IN_PROGRESS.toUpperCase())).toBe(true);
        workflows.findVersion = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
        expect(await directory().referencesStatus('not-a-uuid', 1, ids.IN_PROGRESS)).toBe(false);
        expect(await directory().referencesStatus(productId, 1, 'en-progreso')).toBe(false);
      });

      it('treats a version that does not exist as a fault: a ticket cannot run on it', async () => {
        const { productId, ids } = await seedProduct();
        await expect(directory().referencesStatus(productId, 9, ids.IN_PROGRESS)).rejects.toThrow(/workflow version/);
      });
    });

    it('knows exactly the validators the products context declares (a new one must be learned by ticketing before it is published)', () => {
      expect(Object.values(TransitionValidator)).toEqual(['NO_OPEN_ESCALATIONS']);
    });
  });

  describe('ProductsTeamDirectory (AssignTicket: the assignee belongs to the owner team)', () => {
    it('says whether the agent is a member of the team, and no for an unknown team or ids that are not ids', async () => {
      const { helpDeskId } = await seedProduct();
      const directory = new ProductsTeamDirectory(teams);
      expect(await directory.hasMember(helpDeskId as string, ADA)).toBe(true);
      expect(await directory.hasMember(helpDeskId as string, GRACE)).toBe(false);
      expect(await directory.hasMember(GHOST, ADA)).toBe(false);
      teams.findById = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect(await directory.hasMember('help-desk', ADA)).toBe(false);
    });

    it('finds the team and the agent whatever the letter case of their ids', async () => {
      const { helpDeskId } = await seedProduct();
      expect(await new ProductsTeamDirectory(teams).hasMember((helpDeskId as string).toUpperCase(), ADA.toUpperCase())).toBe(true);
    });

    it('names a team (ReplyToCustomer: the signature and the PRODUCT_ONLY sender, ADR-0048 §8), and nothing for an unknown team or a value that is not an id', async () => {
      const { helpDeskId } = await seedProduct();
      const directory = new ProductsTeamDirectory(teams);
      const name = (await teams.findById(helpDeskId as string)).unwrap().toSnapshot().name;
      expect((await directory.nameOf((helpDeskId as string).toUpperCase())).unwrap()).toBe(name);
      expect((await directory.nameOf(GHOST)).isNone()).toBe(true);
      expect((await directory.nameOf('help-desk')).isNone()).toBe(true);
    });
  });

  describe('ProductsImportTeamDirectory (ImportHistoricalTicket: the mapped owner team belongs to the product, ADR-0078 §3)', () => {
    it('says yes only for a team of that product, whatever the letter case, and no for another product\'s team, an unknown team or a value that is not an id', async () => {
      const a = await seedProduct();
      const b = await seedProduct({ prefix: 'OTR' });
      const directory = new ProductsImportTeamDirectory(teams);
      expect(await directory.isTeamOf(a.productId, a.helpDeskId as string)).toBe(true);
      expect(await directory.isTeamOf(a.productId.toUpperCase(), (a.helpDeskId as string).toUpperCase())).toBe(true);
      expect(await directory.isTeamOf(a.productId, b.helpDeskId as string)).toBe(false);
      expect(await directory.isTeamOf(a.productId, GHOST)).toBe(false);
      teams.findById = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect(await directory.isTeamOf(a.productId, 'help-desk')).toBe(false);
      expect(await directory.isTeamOf('ibu', a.helpDeskId as string)).toBe(false);
    });
  });

  describe('ProductsInternalRequestTargetDirectory (OpenInternalRequest: does the product receive internal requests, ADR-0110 §2)', () => {
    const receiving = async (options: { active?: boolean; receives?: boolean } = {}): Promise<string> => {
      const { productId } = await seedProduct({ active: options.active ?? true });
      if (options.receives !== false) {
        const product = (await products.findById(productId)).unwrap();
        product.configureInternalRequests(true, ctx());
        expectOk(await products.save(product));
      }
      return productId;
    };

    it('answers yes for an active product that receives them, however its id is spelled', async () => {
      const productId = await receiving();
      expect(await new ProductsInternalRequestTargetDirectory(products).receivesInternalRequests(productId.toUpperCase())).toBe(true);
    });

    it.each([
      ['a product that does not receive them', { receives: false }],
      ['an inactive product that receives them', { active: false }],
    ])('answers no for %s', async (_, options) => {
      const productId = await receiving(options);
      expect(await new ProductsInternalRequestTargetDirectory(products).receivesInternalRequests(productId)).toBe(false);
    });

    it('answers no for a product that does not exist and for a value that is not an id, without reaching the store', async () => {
      const directory = new ProductsInternalRequestTargetDirectory(products);
      expect(await directory.receivesInternalRequests('00000000-0000-7000-8000-0000000000fe')).toBe(false);
      expect(await directory.receivesInternalRequests('TI')).toBe(false);
    });
  });

  describe('ProductsReplySettingsDirectory (ReplyToCustomer: how the replies of a product leave, ADR-0048 §8)', () => {
    it('answers the name of the product and the default settings of a product that never set them', async () => {
      const { productId } = await seedProduct();
      const settings = (await new ProductsReplySettingsDirectory(products).replySettingsFor(productId.toUpperCase())).unwrap();
      expect(settings).toEqual({ signatureFiles: [], productName: 'iBuilder', undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', signature: null, customerLanguage: 'es', quoteMode: 'NONE', acknowledgement: { enabled: false, template: null }, escalationNotice: { enabled: false, template: null }, satisfactionSurvey: DEFAULT_SATISFACTION_SURVEY_SETTINGS });
    });

    it('answers the files of the signature with their sizes, which count toward the total of a reply (ADR-0049 §2, ADR-0087 §7)', async () => {
      const { productId } = await seedProduct();
      const product = (await products.findById(productId)).unwrap();
      const logo = { id: '00000000-0000-7000-8000-00000000f001', size: 2048 };
      expectOk(product.attachSignatureFile(logo, ctx()));
      expectOk(await products.save(product));
      expect((await new ProductsReplySettingsDirectory(products).replySettingsFor(productId)).unwrap().signatureFiles).toEqual([logo]);
    });

    it('answers the acknowledgement of new e-mail tickets as the PRODUCT_ADMIN configured it (ADR-0050)', async () => {
      const { productId } = await seedProduct();
      const product = (await products.findById(productId)).unwrap();
      expectOk(product.configureAcknowledgement({ enabled: true, template: 'Ticket {{ticket.number}}' }, ctx()));
      expectOk(await products.save(product));
      expect((await new ProductsReplySettingsDirectory(products).replySettingsFor(productId)).unwrap().acknowledgement).toEqual({ enabled: true, template: 'Ticket {{ticket.number}}' });
    });

    it('answers the escalation notice as the PRODUCT_ADMIN configured it (ADR-0053)', async () => {
      const { productId } = await seedProduct();
      const product = (await products.findById(productId)).unwrap();
      expectOk(product.configureEscalationNotice({ enabled: true, template: 'Hola {{contact.firstName}}' }, ctx()));
      expectOk(await products.save(product));
      expect((await new ProductsReplySettingsDirectory(products).replySettingsFor(productId)).unwrap().escalationNotice).toEqual({ enabled: true, template: 'Hola {{contact.firstName}}' });
    });

    it('answers nothing for an unknown product or a value that is not an id', async () => {
      const directory = new ProductsReplySettingsDirectory(products);
      expect((await directory.replySettingsFor(GHOST)).isNone()).toBe(true);
      expect((await directory.replySettingsFor('acme')).isNone()).toBe(true);
    });
  });
});

describe('ProductsCustomFieldFormDirectory.catalogOf (a move or a split to another product compares values with it, ADR-0118 §11)', () => {
  const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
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

  it('answers every field with its key, type, fill, trust, source, a STATIC SELECT\'s options, whether it is archived, whether the customer sees it, its label and whether it is shared with integrations, and nothing for a product without a catalog or a value that is not an id', async () => {
    const catalogs = new InMemoryCustomFieldCatalogRepository();
    const fields = [
      definition('00000000-0000-7000-8000-00000000f001', 'project', { archived: true }),
      definition('00000000-0000-7000-8000-00000000f002', 'workSite', { type: 'SELECT', source: 'HOST' }),
      definition('00000000-0000-7000-8000-00000000f003', 'plan', { type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false, sharedWithIntegrations: true }),
      definition('00000000-0000-7000-8000-00000000f004', 'platform', { type: 'SELECT', options: [{ value: 'web', label: 'Web' }] }),
    ];
    expectOk(await catalogs.save(CustomFieldCatalog.fromSnapshot({ id: PRODUCT, version: 0, fields })));
    const directory = new ProductsCustomFieldFormDirectory(catalogs, new InMemoryTopicTreeRepository(), new InMemoryOrganizationCustomFieldCatalogRepository());
    expect(await directory.catalogOf(PRODUCT.toUpperCase())).toEqual([
      { fieldId: '00000000-0000-7000-8000-00000000f001', key: 'project', type: 'TEXT', fill: 'MANUAL', archived: true, visibleToCustomer: true, label: 'Label an admin wrote', sharedWithIntegrations: false },
      { fieldId: '00000000-0000-7000-8000-00000000f002', key: 'workSite', type: 'SELECT', fill: 'MANUAL', source: 'HOST', archived: false, visibleToCustomer: true, label: 'Label an admin wrote', sharedWithIntegrations: false },
      { fieldId: '00000000-0000-7000-8000-00000000f003', key: 'plan', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', archived: false, visibleToCustomer: false, label: 'Label an admin wrote', sharedWithIntegrations: true },
      { fieldId: '00000000-0000-7000-8000-00000000f004', key: 'platform', type: 'SELECT', fill: 'MANUAL', options: [{ value: 'web', label: 'Web' }], archived: false, visibleToCustomer: true, label: 'Label an admin wrote', sharedWithIntegrations: false },
    ]);
    expect(await directory.catalogOf('00000000-0000-7000-8000-0000000000bb')).toEqual([]);
    expect(await directory.catalogOf('not-an-id')).toEqual([]);
  });

  // ADR-0120 §2, §8: a move, a split and the form of a ticket read an adopted field with the organization's label and options.
  it('answers an adopted field with the label and options of the organization, in the catalog and in the form', async () => {
    const catalogs = new InMemoryCustomFieldCatalogRepository();
    const organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const plan = expectOk(organization.addField({ key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }] }, ctx()));
    const definition = organization.field(plan);
    if (definition === undefined) throw new Error('missing definition');
    expectOk(await organizations.save(organization));
    const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
    expectOk(catalog.adoptOrganizationField(definition, { defaultRule: 'REQUIRED' }, ctx()));
    expectOk(await catalogs.save(catalog));
    const directory = new ProductsCustomFieldFormDirectory(catalogs, new InMemoryTopicTreeRepository(), organizations);
    expect(await directory.catalogOf(PRODUCT)).toEqual([
      { fieldId: plan, key: 'plan', type: 'SELECT', fill: 'MANUAL', options: [{ value: 'basic', label: 'Básico' }], archived: false, visibleToCustomer: true, label: 'Plan', sharedWithIntegrations: false },
    ]);
    const form = await directory.formOf({ productId: PRODUCT, topicId: null, values: {}, hostOptions: 'LABELLED' });
    expect(form.fields).toEqual([expect.objectContaining({ fieldId: plan, definition: expect.objectContaining({ label: 'Plan' }) })]);
    expect(form.fields[0]?.rule).not.toBeNull();

    // the product stores no label nor options: a change in the organization reaches both reads at once, with the rule the product adopted it with
    const options = [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }];
    const stored = (await organizations.findByTenant(TEST_TENANT_ID)).unwrap();
    expectOk(stored.changeField(plan, { label: 'Plan contratado', help: 'Lo contratado', options }, ctx()));
    expectOk(await organizations.save(stored));
    expect(await directory.catalogOf(PRODUCT)).toEqual([
      { fieldId: plan, key: 'plan', type: 'SELECT', fill: 'MANUAL', options, archived: false, visibleToCustomer: true, label: 'Plan contratado', sharedWithIntegrations: false },
    ]);
    const changed = await directory.formOf({ productId: PRODUCT, topicId: null, values: {}, hostOptions: 'LABELLED' });
    expect(changed.fields).toEqual([expect.objectContaining({ fieldId: plan, rule: 'REQUIRED', definition: expect.objectContaining({ label: 'Plan contratado', help: 'Lo contratado', options }) })]);
  });

  // ADR-0143 §2, §3: ticketing reads the file configuration of a FILE field from the form, the catalog and the organization's catalog.
  it('answers the maxFiles and accepts of a FILE field in the form, in the catalog and, for an organization field, in the organization catalog, and checks a value against maxFiles', async () => {
    const catalogs = new InMemoryCustomFieldCatalogRepository();
    const organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const plans = expectOk(organization.addField({ key: 'plans', label: 'Planos', type: 'FILE', maxFiles: 3, accepts: ['PDF'] }, ctx()));
    const definition = organization.field(plans);
    if (definition === undefined) throw new Error('missing definition');
    expectOk(await organizations.save(organization));
    const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
    const photo = expectOk(catalog.addField({ key: 'photo', label: 'Foto', type: 'FILE', maxFiles: 2, accepts: ['IMAGE'] }, ctx()));
    const note = expectOk(catalog.addField({ key: 'note', label: 'Nota', type: 'TEXT' }, ctx()));
    expectOk(catalog.adoptOrganizationField(definition, {}, ctx(), organization.fields()));
    expectOk(await catalogs.save(catalog));
    const directory = new ProductsCustomFieldFormDirectory(catalogs, new InMemoryTopicTreeRepository(), organizations);
    const ids = ['00000000-0000-7000-8000-00000000aa01', '00000000-0000-7000-8000-00000000aa02', '00000000-0000-7000-8000-00000000aa03'];

    const form = await directory.formOf({ productId: PRODUCT, topicId: null, values: { photo: ids.slice(0, 2), plans: ids, note: 'x' }, hostOptions: 'LABELLED' });
    const entry = (id: string) => form.fields.find((f) => f.fieldId === id);
    expect(entry(photo)).toMatchObject({ type: 'FILE', definition: { type: 'FILE', maxFiles: 2, accepts: ['IMAGE'], options: [] }, checked: { ok: true, value: ids.slice(0, 2) } });
    expect(entry(plans)).toMatchObject({ definition: { maxFiles: 3, accepts: ['PDF'] }, checked: { ok: true, value: ids } });
    expect(entry(note)?.definition).not.toHaveProperty('maxFiles');
    const tooMany = await directory.formOf({ productId: PRODUCT, topicId: null, values: { photo: ids }, hostOptions: 'LABELLED' });
    expect(tooMany.fields.find((f) => f.fieldId === photo)?.checked).toEqual({ ok: false, problem: 'TOO_LONG' });

    const fields = await directory.catalogOf(PRODUCT);
    expect(fields.find((f) => f.fieldId === photo)).toMatchObject({ type: 'FILE', maxFiles: 2, accepts: ['IMAGE'] });
    expect(fields.find((f) => f.fieldId === plans)).toMatchObject({ maxFiles: 3, accepts: ['PDF'] });
    expect(fields.find((f) => f.fieldId === note)).not.toHaveProperty('maxFiles');
    expect(await directory.organizationCatalogOf()).toEqual([{ fieldId: plans, key: 'plans', type: 'FILE', fill: 'MANUAL', archived: false, label: 'Planos', maxFiles: 3, accepts: ['PDF'] }]);
  });

  // ADR-0120 §8: the inbox checks a filter by an organization field without a product against the organization's catalog.
  it('answers the organization catalog, archived fields included, with the organization label and options and no product part', async () => {
    const organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    const directory = new ProductsCustomFieldFormDirectory(new InMemoryCustomFieldCatalogRepository(), new InMemoryTopicTreeRepository(), organizations);
    expect(await directory.organizationCatalogOf()).toEqual([]);
    const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const plan = expectOk(organization.addField({ key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }] }, ctx()));
    const seats = expectOk(organization.addField({ key: 'seats', label: 'Seats', type: 'NUMBER' }, ctx()));
    const site = expectOk(organization.addField({ key: 'site', label: 'Site', type: 'SELECT', source: 'HOST' }, ctx()));
    expectOk(organization.archiveField(seats, ctx()));
    expectOk(await organizations.save(organization));
    expect(await directory.organizationCatalogOf()).toEqual([
      { fieldId: plan, key: 'plan', type: 'SELECT', fill: 'MANUAL', options: [{ value: 'basic', label: 'Básico' }], archived: false, label: 'Plan' },
      { fieldId: seats, key: 'seats', type: 'NUMBER', fill: 'MANUAL', archived: true, label: 'Seats' },
      { fieldId: site, key: 'site', type: 'SELECT', fill: 'MANUAL', source: 'HOST', archived: false, label: 'Site' },
    ]);
  });
});
