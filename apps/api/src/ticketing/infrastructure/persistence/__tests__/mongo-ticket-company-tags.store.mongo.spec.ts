import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { ProductsCompanyTagDirectory } from '../../../../products/infrastructure/ticketing-directories.js';
import { CompanyTagAssignmentSchema } from '../../../../products/infrastructure/persistence/company-tag-assignment.schema.js';
import type { CompanyTagAssignmentDoc } from '../../../../products/infrastructure/persistence/company-tag-assignment.schema.js';
import { MongoCompanyTagAssignments } from '../../../../products/infrastructure/persistence/mongo-company-tag-assignments.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { Ok } from '../../../../shared/kernel/result.js';
import type { CompanyTagDirectory } from '../../../application/ports/company-tag.directory.js';
import type { TicketCompanyTagsStore } from '../../../application/ports/ticket-company-tags.store.js';
import { RefreshTicketCompanyTags } from '../../../application/refresh-ticket-company-tags.js';
import { COMPANY_TICKETS_SORT, companyTicketsFilter, MongoTicketCompanyTagsStore } from '../mongo-ticket-company-tags.store.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { ACME, CHURN, GLOBEX, MIGRATION, PRODUCT, seedTicket, ticketCompanyTagsStoreContract } from './ticket-company-tags.store.contract.js';

/** A promise and the function that settles it, to hold one unit of work at a chosen point while another one runs to its end. */
function gate(): { readonly opened: Promise<void>; open(): void } {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

describe('MongoTicketCompanyTagsStore', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let outbox: Model<OutboxDoc>;
  let rows: Model<CompanyTagAssignmentDoc>;
  let repository: MongoTicketRepository;
  let store: MongoTicketCompanyTagsStore;
  let assignments: MongoCompanyTagAssignments;
  let uow: MongoTransactionRunner;
  let sequence = 500;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    rows = db.connection.model<CompanyTagAssignmentDoc>('CompanyTagAssignment', CompanyTagAssignmentSchema);
    await Promise.all([tickets.init(), outbox.init(), rows.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    uow = new MongoTransactionRunner(db.connection);
    repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(uow, outbox, new OutboxMapper(schemas)));
    store = new MongoTicketCompanyTagsStore(scoped(tickets));
    assignments = new MongoCompanyTagAssignments(scoped(rows), new FakeIdGenerator());
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([tickets.deleteMany({}), outbox.deleteMany({}), rows.deleteMany({})]);
  };
  const companyTagIdsOf = async (ticketId: string): Promise<string[]> => {
    const doc = await tickets.collection.findOne({ _id: toBinary(ticketId) } as never);
    return ((doc?.['companyTagIds'] ?? []) as Parameters<typeof fromBinary>[0][]).map(fromBinary);
  };
  const revisionOf = async (ticketId: string): Promise<unknown> => (await tickets.collection.findOne({ _id: toBinary(ticketId) } as never))?.['companyTagsRevision'];
  /** What an admin's change of a company's tags commits: the row, in a unit of work of its own. */
  const setCompanyTags = (companyId: string, tagIds: readonly string[]) =>
    uow.run(async () => {
      await assignments.assign(PRODUCT, companyId, tagIds);
      return Ok(undefined);
    });
  const refreshWith = (directory: CompanyTagDirectory, tagsStore: TicketCompanyTagsStore = store) => new RefreshTicketCompanyTags(tagsStore, directory, uow, new FakeAppLogger(), 2);

  ticketCompanyTagsStoreContract(() => Promise.resolve({ store, tickets: repository, reset, companyTagIdsOf }));

  it('modifies the document on every write, the same set included, so that a concurrent writer that read an older set conflicts', async () => {
    await reset();
    const ticket = await seedTicket(repository, (sequence += 1));
    await store.write([ticket], { productId: PRODUCT, companyId: ACME }, [CHURN]);
    await store.write([ticket], { productId: PRODUCT, companyId: ACME }, [CHURN]);
    expect(await revisionOf(ticket)).toBe(2);
    expect(await companyTagIdsOf(ticket)).toEqual([CHURN]);
  });

  it('walks the tickets of a company through the company index, in its order, with no sort stage and never a scan', async () => {
    await reset();
    for (let i = 0; i < 30; i += 1) await seedTicket(repository, (sequence += 1), { companyId: i % 10 === 0 ? ACME : GLOBEX, minutes: i });
    const explained = (await tickets.collection
      .find({ ...companyTicketsFilter(PRODUCT, ACME, { id: '00000000-0000-7000-8000-0000000000ff', createdAt: new Date(Date.UTC(2026, 5, 1, 13)) }), tenantId: toBinary(TEST_TENANT_ID) })
      .sort(COMPANY_TICKETS_SORT)
      .limit(2)
      .explain('executionStats')) as unknown as { queryPlanner: { winningPlan: unknown }; executionStats: { totalDocsExamined: number; nReturned: number } };
    const plan = JSON.stringify(explained.queryPlanner.winningPlan);
    expect(plan).toContain('tenantId_1_contact.companyId_1_createdAt_-1__id_-1');
    expect(plan).not.toContain('COLLSCAN');
    expect(plan).not.toContain('"stage":"SORT"');
    expect(explained.executionStats.nReturned).toBe(2);
    expect(explained.executionStats.totalDocsExamined).toBe(2);
  });

  // ADR-0091 §4, the race of the two consumers. Each run reads the current tags and writes in ONE transaction (snapshot isolation), conditional on the ticket's product and
  // company, and every write modifies the document: so a run that read an older state conflicts with the run that wrote after it, and the driver runs it again on the newer one.
  describe('the two refreshes interleaved converge on the current state', () => {
    it.each<[string, readonly string[]]>([
      ['the ticket had no tags yet', []],
      // The writer that commits first writes the SAME set the ticket already had: only the revision makes it a write the stale run conflicts with.
      ['the company tag change writes the set the ticket already had', [CHURN]],
    ])('a ticket refresh that read the company tags before an admin changed them and their refresh ran (%s) ends with the new tags', async (_, before) => {
      await reset();
      const ticket = await seedTicket(repository, (sequence += 1));
      await tickets.collection.updateOne({ _id: toBinary(ticket) }, { $set: { companyTagIds: before.map(toBinary) } });
      await setCompanyTags(ACME, [MIGRATION]); // the state the ticket refresh reads first
      const real = new ProductsCompanyTagDirectory(assignments);
      const held = gate();
      // Started OUTSIDE the ticket refresh's transaction, so it commits on its own: the admin's change back to CHURN and the refresh of the company that follows it.
      const concurrent = (async () => {
        await held.opened;
        await setCompanyTags(ACME, [CHURN]);
        await refreshWith(real).ofCompany(PRODUCT, ACME);
      })();
      let reads = 0;
      const stale: CompanyTagDirectory = {
        tagsOf: async (productId, companyId) => {
          const tags = await real.tagsOf(productId, companyId);
          reads += 1;
          if (reads === 1) {
            held.open();
            await concurrent; // the company's refresh commits while this run holds what it read
          }
          return tags;
        },
      };
      await refreshWith(stale).ofTicket(ticket);
      expect(reads).toBe(2); // the first run conflicted and ran again on the newer state
      expect(await companyTagIdsOf(ticket)).toEqual([CHURN]);
    });

    it('a company refresh that listed a ticket before it moved to another company leaves it with the new company\'s tags', async () => {
      await reset();
      const ticket = await seedTicket(repository, (sequence += 1));
      await setCompanyTags(ACME, [CHURN]);
      await setCompanyTags(GLOBEX, [MIGRATION]);
      const real = new ProductsCompanyTagDirectory(assignments);
      const held = gate();
      const concurrent = (async () => {
        await held.opened;
        await tickets.collection.updateOne({ _id: toBinary(ticket) }, { $set: { 'contact.companyId': toBinary(GLOBEX) } }); // the ticket's change of company commits
        await refreshWith(real).ofTicket(ticket); // and its event refreshes it
      })();
      let writes = 0;
      const paused: TicketCompanyTagsStore = {
        stateOf: (id) => store.stateOf(id),
        ticketsOf: (...args) => store.ticketsOf(...args),
        write: async (...args) => {
          writes += 1;
          if (writes === 1) {
            held.open();
            await concurrent; // the ticket moved and was refreshed between the walk and this write
          }
          return store.write(...args);
        },
      };
      await refreshWith(real, paused).ofCompany(PRODUCT, ACME);
      expect(await companyTagIdsOf(ticket)).toEqual([MIGRATION]);
    });
  });
});
