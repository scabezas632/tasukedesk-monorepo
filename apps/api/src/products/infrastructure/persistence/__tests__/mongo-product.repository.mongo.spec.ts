import { productsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { fromBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { CustomerIssuerTakenError, ProductPrefixTakenError } from '../../../domain/product.errors.js';
import { Product } from '../../../domain/product.js';
import { ProductSchema } from '../product.schema.js';
import type { ProductDoc } from '../product.schema.js';
import { MongoProductRepository } from '../mongo-product.repository.js';
import { productRepositoryContract } from './product.repository.contract.js';
import { TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

describe('MongoProductRepository', () => {
  let db: TestDatabase;
  let products: Model<ProductDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoProductRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    products = db.connection.model<ProductDoc>('Product', ProductSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([products.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoProductRepository(scoped(products), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([products.deleteMany({}), outbox.deleteMany({})]);
  };

  productRepositoryContract(() => Promise.resolve({ repository, reset }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()); // one id sequence: two products never share an id
  const system = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const aProduct = (prefix: string, name = 'iBuilder'): Product => expectOk(Product.create({ name, prefix }, system()));

  it('writes the event with the aggregate, validated against the products contracts, without the name', async () => {
    await reset();
    const product = aProduct('IBU', 'Secret product name');
    expectOk(await repository.save(product));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId)])).toEqual([['products.product-created', 'Product', product.id]]);
    expect(JSON.stringify(rows)).not.toContain('Secret product name');
  });

  it('stores the id as a BSON UUID and nothing else that identifies a person', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(await repository.save(product));
    const raw = await products.collection.findOne({});
    expect((raw?._id as unknown as { sub_type: number }).sub_type).toBe(4); // Binary subtype 4: UUID, never text (ADR-0018)
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'active', 'customerIdentity', 'name', 'prefix', 'tenantId', 'version']); // the configuration of the customer token verification is not personal data
    expect(raw?.['customerIdentity']).toBeNull();
  });

  it('has exactly two unique indexes besides _id: the prefix per tenant and, partial and in the whole installation, the customer token issuer (ADR-0023, ADR-0030)', async () => {
    const unique = (await products.collection.indexes()).filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique.map((i) => i.key)).toEqual([{ tenantId: 1, prefix: 1 }, { 'customerIdentity.issuer': 1 }]);
    expect(unique.find((i) => 'customerIdentity.issuer' in (i.key as object))).toMatchObject({ partialFilterExpression: { 'customerIdentity.issuer': { $type: 'string' } } });
  });

  // Two admins that both found the issuer free and both take it: only the unique index can stop that.
  it('lets exactly one of two concurrent products take the same issuer, leaving the loser without its event', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const [a, b] = [aProduct('AAA'), aProduct('BBB')];
      expectOk(await repository.save(a));
      expectOk(await repository.save(b));
      const [la, lb] = [(await repository.findById(a.id)).unwrap(), (await repository.findById(b.id)).unwrap()];
      for (const product of [la, lb]) expectOk(product.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json' }, system()));
      const results = await Promise.all([repository.save(la), repository.save(lb)]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expectErr(results.find((r) => r.isErr()) as (typeof results)[number], CustomerIssuerTakenError);
      expect(await products.countDocuments({ 'customerIdentity.issuer': 'https://auth.acme.example.com' })).toBe(1);
      expect(await outbox.countDocuments({ type: 'products.customer-identity-configured' })).toBe(1); // the loser's transaction rolled its event back
    }
  });

  it('refuses a taken prefix without leaving an outbox row, and only the second of two concurrent creations loses', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const prefix = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'][round] as string;
      const results = await Promise.all([repository.save(aProduct(prefix)), repository.save(aProduct(prefix))]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expect(expectErr(results.find((r) => r.isErr()) as (typeof results)[number], ProductPrefixTakenError).prefix).toBe(prefix);
      expect(await products.countDocuments({ prefix })).toBe(1);
      expect(await outbox.countDocuments({})).toBe(1); // the loser's transaction rolled its event back
    }
  });
});
