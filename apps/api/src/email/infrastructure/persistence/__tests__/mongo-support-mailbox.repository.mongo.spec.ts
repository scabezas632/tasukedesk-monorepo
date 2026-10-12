import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emailEventSchemas } from '@tasuke/contracts';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import { SupportMailbox } from '../../../domain/support-mailbox.js';
import { mailboxAddressModelOf, MongoMailboxAddressDirectory } from '../mongo-mailbox-address.directory.js';
import type { MailboxAddressDoc } from '../mongo-mailbox-address.directory.js';
import { MongoSupportMailboxRepository } from '../mongo-support-mailbox.repository.js';
import { SupportMailboxSchema } from '../support-mailbox.schema.js';
import type { SupportMailboxDoc } from '../support-mailbox.schema.js';
import { supportMailboxRepositoryContract } from './support-mailbox.repository.contract.js';

describe('MongoSupportMailboxRepository', () => {
  let db: TestDatabase;
  let mailboxes: Model<SupportMailboxDoc>;
  let addresses: Model<MailboxAddressDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoSupportMailboxRepository;
  let directory: MongoMailboxAddressDirectory;

  beforeAll(async () => {
    db = await openTestDatabase();
    mailboxes = db.connection.model<SupportMailboxDoc>('SupportMailbox', SupportMailboxSchema);
    addresses = mailboxAddressModelOf(db.directory);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([mailboxes.init(), addresses.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(emailEventSchemas)) schemas.register(type, schema); // the real contracts
    directory = new MongoMailboxAddressDirectory(addresses, testTenants);
    repository = new MongoSupportMailboxRepository(scoped(mailboxes), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)), directory);
  });
  afterAll(async () => {
    await db.close();
  });
  const clear = async (): Promise<void> => {
    await Promise.all([mailboxes.deleteMany({}), addresses.deleteMany({}), outbox.deleteMany({})]);
  };

  supportMailboxRepositoryContract(() => Promise.resolve({ repository, directory, reset: clear }));

  it('writes its events with the mailbox, validated against the e-mail contracts, never the address nor the token', async () => {
    await clear();
    const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const mailbox = expectOk(SupportMailbox.register({ address: 'soporte@acme.example.com', aliases: [], productId: null }, ctx));
    mailbox.connect('v1.k.sealed' as SealedSecret, ctx);
    expectOk(await repository.save(mailbox));
    const rows = await outbox.find().lean();
    expect(rows.map((row) => row.type)).toEqual(['email.mailbox-registered', 'email.mailbox-connected']);
    expect(JSON.stringify(rows)).not.toMatch(/acme|sealed/);
  });

  it('has its unique indexes lead with the tenant: one mailbox per product, one default mailbox', async () => {
    const unique = (await mailboxes.collection.indexes()).filter((index) => index.unique === true);
    expect(unique.map((index) => [index.key, index.partialFilterExpression ?? null])).toEqual([
      [{ tenantId: 1, productId: 1 }, { isDefault: false }],
      [{ tenantId: 1, isDefault: 1 }, { isDefault: true }],
    ]);
  });

  it('refuses an address another mailbox took between the check and the write (the unique key), and keeps the addresses it had', async () => {
    await clear();
    const first = '00000000-0000-7000-8000-0000000000f1';
    const second = '00000000-0000-7000-8000-0000000000f2';
    expect(await directory.record(first, ['soporte@acme.example.com'])).toBe('RECORDED');
    expect(await directory.record(second, ['otro@acme.example.com'])).toBe('RECORDED');
    // The race: the check of `second` ran before `first` took the address, so it saw it free.
    const racing = new MongoMailboxAddressDirectory(Object.assign(Object.create(addresses) as typeof addresses, { exists: () => ({ exec: () => Promise.resolve(null) }) }), testTenants);
    expect(await racing.record(second, ['otro@acme.example.com', 'soporte@acme.example.com'])).toBe('ADDRESS_TAKEN');
    expect((await addresses.findById('soporte@acme.example.com').lean())?.mailboxId).toEqual(toBinary(first));
  });
});
