import { productsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { ProductGroup } from '../../../domain/product-group.js';
import { MongoProductGroupRepository } from '../mongo-product-group.repository.js';
import { ProductGroupSchema } from '../product-group.schema.js';
import type { ProductGroupDoc } from '../product-group.schema.js';
import { PRODUCT_A, TOPIC_A, productGroupRepositoryContract } from './product-group.repository.contract.js';
import { TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

/**
 * The payload contracts of the group's events, strict like every products contract (ids only). Registered here until they join `productsEventSchemas` in
 * `@tasuke/contracts`; then the real contracts replace them, as for every other repository of the context.
 */
const id = z.uuid();
const productGroupEventSchemas = {
  'products.product-group-created': z.strictObject({ groupId: id }),
  'products.product-group-renamed': z.strictObject({ groupId: id }),
  'products.product-group-deleted': z.strictObject({ groupId: id }),
  'products.product-group-member-added': z.strictObject({ groupId: id, productId: id }),
  'products.product-group-member-removed': z.strictObject({ groupId: id, productId: id, removedAliasIds: z.array(id) }),
  'products.product-group-customer-identity-configured': z.strictObject({ groupId: id }),
  'products.product-group-widget-appearance-configured': z.strictObject({ groupId: id }),
  'products.product-group-alias-added': z.strictObject({ groupId: id, aliasId: id, productId: id, topicId: id }),
  'products.product-group-alias-renamed': z.strictObject({ groupId: id, aliasId: id }),
  'products.product-group-alias-removed': z.strictObject({ groupId: id, aliasId: id }),
  'products.product-group-aliases-reordered': z.strictObject({ groupId: id, aliasIds: z.array(id) }),
};

describe('MongoProductGroupRepository', () => {
  let db: TestDatabase;
  let groups: Model<ProductGroupDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoProductGroupRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    groups = db.connection.model<ProductGroupDoc>('ProductGroup', ProductGroupSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([groups.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...productsEventSchemas, ...productGroupEventSchemas })) schemas.register(type, schema);
    repository = new MongoProductGroupRepository(scoped(groups), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([groups.deleteMany({}), outbox.deleteMany({})]);
  };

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
