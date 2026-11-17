import { productsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import type { DirectoryModels } from '../../../../shared/infrastructure/directory/directory.schema.js';
import type { MongoGlobalDirectory } from '../../../../shared/infrastructure/directory/mongo-global-directory.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { CustomerIssuerTakenError } from '../../../domain/product.errors.js';
import { ProductGroup } from '../../../domain/product-group.js';
import { MongoProductGroupRepository } from '../mongo-product-group.repository.js';
import { ProductGroupSchema } from '../product-group.schema.js';
import type { ProductGroupDoc } from '../product-group.schema.js';
import { PRODUCT_A, TOPIC_A, productGroupRepositoryContract } from './product-group.repository.contract.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, inTenant, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

describe('MongoProductGroupRepository', () => {
  let db: TestDatabase;
  let groups: Model<ProductGroupDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoProductGroupRepository;
  let writer: AggregateWriter;
  let unitOfWork: MongoTransactionRunner;
  let directory: DirectoryModels;
  let globalDirectory: MongoGlobalDirectory;
  let resetDirectory: () => Promise<void>;

  beforeAll(async () => {
    db = await openTestDatabase();
    const built = await testDirectory(db);
    [directory, globalDirectory, resetDirectory] = [built.models, built.directory, built.reset];
    groups = db.connection.model<ProductGroupDoc>('ProductGroup', ProductGroupSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([groups.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsEventSchemas)) schemas.register(type, schema);
    unitOfWork = new MongoTransactionRunner(db.connection);
    writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    repository = new MongoProductGroupRepository(scoped(groups), writer, globalDirectory);
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([groups.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
  };
  afterEach(() => {
    vi.restoreAllMocks();
  });

  productGroupRepositoryContract(() => Promise.resolve({ repository, reset }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()); // one id sequence: two groups never share an id
  const system = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const aGroup = (name = 'iBuilder suite'): ProductGroup => {
    const group = expectOk(ProductGroup.create({ name }, system()));
    expectOk(group.addMember(PRODUCT_A, system()));
    expectOk(group.addAlias({ productId: PRODUCT_A, topicId: TOPIC_A, label: 'Secret alias label' }, system()));
    return group;
  };

  it('writes the events with the aggregate, without the name of the group or the label of an alias', async () => {
    await reset();
    const group = aGroup('Secret group name');
    expectOk(await repository.save(group));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId)]).sort()).toEqual([
      ['products.product-group-alias-added', 'ProductGroup', group.id],
      ['products.product-group-created', 'ProductGroup', group.id],
      ['products.product-group-member-added', 'ProductGroup', group.id],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Secret group name|Secret alias label/);
  });

  it('stores every id, members and aliases included, as a BSON UUID (never text, ADR-0018)', async () => {
    await reset();
    expectOk(await repository.save(aGroup()));
    const raw = await groups.collection.findOne({});
    const alias = raw?.['aliases'][0];
    expect([raw?._id, raw?.['tenantId'], raw?.['members'][0], alias?.id, alias?.productId, alias?.topicId].map((value: { sub_type: number }) => value.sub_type)).toEqual([4, 4, 4, 4, 4, 4]);
  });

  it('reads a document that lacks members, aliases, customer identity and widget appearance as empty, without a migration', async () => {
    await reset();
    const group = aGroup();
    expectOk(group.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json' }, system()));
    expectOk(group.configureWidgetAppearance({ radius: 4 }, system()));
    expectOk(await repository.save(group));
    await groups.collection.updateOne({}, { $unset: { members: '', aliases: '', customerIdentity: '', widgetAppearance: '' } });
    expect(Object.keys((await groups.collection.findOne({})) ?? {})).not.toContain('aliases');
    const reloaded = (await repository.findById(group.id)).unwrap();
    expect(reloaded.toSnapshot()).toMatchObject({ members: [], aliases: [], customerIdentity: null, widgetAppearance: null });
    expect(reloaded.widgetAppearance).toEqual({});
  });

  it('reads an identity whose key lists are absent as having none', async () => {
    await reset();
    const group = aGroup();
    expectOk(group.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json' }, system()));
    expectOk(await repository.save(group));
    await groups.collection.updateOne({}, { $unset: { 'customerIdentity.publicKeys': '', 'customerIdentity.allowedOrigins': '' } });
    expect((await repository.findById(group.id)).unwrap().customerIdentity).toMatchObject({ jwksUri: 'https://auth.acme.example.com/jwks.json', publicKeys: [], allowedOrigins: [] });
  });

  it('keeps an empty widget appearance when a group goes back to inheriting everything (minimize off)', async () => {
    await reset();
    const group = aGroup();
    expectOk(group.configureWidgetAppearance({ radius: 4 }, system()));
    expectOk(await repository.save(group));
    const configured = (await repository.findById(group.id)).unwrap();
    expectOk(configured.configureWidgetAppearance({}, system()));
    expectOk(await repository.save(configured));
    expect((await groups.collection.findOne({}))?.['widgetAppearance']).toEqual({});
    expect((await repository.findById(group.id)).unwrap().toSnapshot().widgetAppearance).toEqual({});
  });

  it('refuses to read a stored widget appearance the parser would not accept: corruption, not inheritance', async () => {
    await reset();
    const group = aGroup();
    expectOk(group.configureWidgetAppearance({ radius: 4 }, system()));
    expectOk(await repository.save(group));
    await groups.collection.updateOne({}, { $set: { 'widgetAppearance.radius': 99 } });
    await expect(repository.findById(group.id)).rejects.toThrow('corrupt widget appearance');
  });

  it('removes a deleted group with its event in one unit of work, and a stale delete writes no event', async () => {
    await reset();
    const group = aGroup();
    expectOk(await repository.save(group));
    const [loaded, stale] = [(await repository.findById(group.id)).unwrap(), (await repository.findById(group.id)).unwrap()];
    loaded.delete(system());
    expectOk(await repository.save(loaded));
    expect(await groups.countDocuments({})).toBe(0);
    expect((await outbox.find({ type: 'products.product-group-deleted' }).lean()).map((r) => [fromBinary(r.aggregateId), r.payload])).toEqual([[group.id, { groupId: group.id }]]);
    stale.delete(system());
    expectErr(await repository.save(stale), ConcurrencyError);
    expect(await outbox.countDocuments({ type: 'products.product-group-deleted' })).toBe(1);
  });

  describe('the directory entry of the group (ADR-0116 §1, ADR-0030 §3)', () => {
    const ISSUER = 'https://auth.suite.example.com';
    const configured = (group: ProductGroup, issuer = ISSUER, allowedOrigins = ['https://suite.acme.example.com']): ProductGroup => {
      expectOk(group.configureCustomerIdentity({ issuer, jwksUri: `${issuer}/jwks.json`, allowedOrigins }, system()));
      return group;
    };
    const entryOf = async (id: string) => {
      const doc = await directory.productGroups.findById(toBinary(id)).lean().exec();
      return doc === null ? null : { tenantId: fromBinary(doc.tenantId), allowedOrigins: doc.allowedOrigins };
    };
    const issuers = async () => (await directory.customerIssuers.find().lean().exec()).map((doc) => [doc._id, doc.ownerKind, doc.groupId === undefined ? undefined : fromBinary(doc.groupId)]);

    it('is written with the group, its origins and its issuer, and replaced when the identity changes', async () => {
      await reset();
      const group = aGroup();
      expectOk(await repository.save(group));
      expect([await entryOf(group.id), await issuers()]).toEqual([{ tenantId: TEST_TENANT_ID, allowedOrigins: [] }, []]);
      const reloaded = configured((await repository.findById(group.id)).unwrap());
      expectOk(await repository.save(reloaded));
      expect([await entryOf(group.id), await issuers()]).toEqual([{ tenantId: TEST_TENANT_ID, allowedOrigins: ['https://suite.acme.example.com'] }, [[ISSUER, 'GROUP', group.id]]]);
      const replaced = configured((await repository.findById(group.id)).unwrap(), 'https://auth.other.example.com', []);
      expectOk(await repository.save(replaced));
      expect(await issuers()).toEqual([['https://auth.other.example.com', 'GROUP', group.id]]); // the issuer it stopped using is free again
    });

    it('refuses an issuer a product holds, storing nothing of the group (one issuer per owner of any kind)', async () => {
      await reset();
      await inTenant(OTHER_TENANT_ID, () => globalDirectory.recordProduct({ productId: PRODUCT_A, active: true, allowedOrigins: [], issuer: ISSUER }));
      const group = configured(aGroup());
      expectErr(await repository.save(group), CustomerIssuerTakenError);
      expect([await groups.countDocuments(), await outbox.countDocuments(), await entryOf(group.id)]).toEqual([0, 0, null]);
    });

    it('refuses an issuer another group holds, in this tenant or another, keeping the stored group as it was', async () => {
      await reset();
      expectOk(await repository.save(configured(aGroup('First'))));
      expectErr(await repository.save(configured(aGroup('Second'))), CustomerIssuerTakenError);
      const rival = await inTenant(OTHER_TENANT_ID, async () => {
        const other = expectOk(ProductGroup.create({ name: 'Rival' }, contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'test' } }))));
        expectOk(await repository.save(other));
        const loaded = configured((await repository.findById(other.id)).unwrap());
        expectErr(await repository.save(loaded), CustomerIssuerTakenError);
        return (await repository.findById(other.id)).unwrap();
      });
      expect([rival.customerIdentity, await groups.countDocuments(), (await issuers()).length]).toEqual([null, 2, 1]);
    });

    it('is not written when the unit of work of the group rolls back: no orphan entry', async () => {
      await reset();
      await unitOfWork.run(async (): Promise<Result<void, string>> => {
        expectOk(await repository.save(configured(aGroup())));
        return Err('rolled back');
      });
      expect([await groups.countDocuments(), await directory.productGroups.countDocuments(), await directory.customerIssuers.countDocuments()]).toEqual([0, 0, 0]);
    });

    it('leaves with a deleted group, freeing its issuer', async () => {
      await reset();
      const group = configured(aGroup());
      expectOk(await repository.save(group));
      const loaded = (await repository.findById(group.id)).unwrap();
      loaded.delete(system());
      expectOk(await repository.save(loaded));
      expect([await entryOf(group.id), await issuers()]).toEqual([null, []]);
      expectOk(await repository.save(configured(aGroup('Next')))); // the issuer is free again
    });

    // Review follow-up F3: the delete, the directory and the event are one unit of work.
    it('rolls the whole delete back when recording its event fails after the document was deleted', async () => {
      await reset();
      const group = configured(aGroup());
      expectOk(await repository.save(group));
      const loaded = (await repository.findById(group.id)).unwrap();
      loaded.delete(system());
      vi.spyOn(writer, 'record').mockRejectedValueOnce(new Error('the outbox is unavailable'));
      await expect(repository.save(loaded)).rejects.toThrow('the outbox is unavailable');
      expect(await groups.countDocuments({ _id: toBinary(group.id) })).toBe(1);
      expect([await entryOf(group.id), await issuers()]).toEqual([{ tenantId: TEST_TENANT_ID, allowedOrigins: ['https://suite.acme.example.com'] }, [[ISSUER, 'GROUP', group.id]]]);
      expect(await outbox.countDocuments({ type: 'products.product-group-deleted' })).toBe(0);
    });
  });

  it('has no unique index besides _id: the customer issuer is unique in the global directory instead (ADR-0116 §1)', async () => {
    const unique = (await groups.collection.indexes()).filter((index) => index.unique === true && index.name !== '_id_');
    expect(unique).toEqual([]);
  });

  it('lists the groups of the organization on an index, not a scan', async () => {
    await reset();
    expectOk(await repository.save(aGroup()));
    expectOk(await repository.save(expectOk(ProductGroup.create({ name: 'Other' }, system()))));
    const plan = await groups.find({ tenantId: toBinary(TEST_TENANT_ID) }).sort({ _id: 1 }).explain('queryPlanner'); // what the chokepoint sends
    expect(JSON.stringify(plan)).toContain('IXSCAN');
    expect(JSON.stringify(plan)).not.toContain('"SORT"');
    expect((await repository.findAll()).map((group) => group.members)).toEqual([[PRODUCT_A], []]);
  });
});
