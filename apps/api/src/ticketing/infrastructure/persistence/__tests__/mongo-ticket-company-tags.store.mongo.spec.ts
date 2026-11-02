import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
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

  // The walk of a big or busy company (ADR-0091 §4): pages of two, three tickets per company below, newest first, so the first page holds the two newest.
  describe('one transaction per page of the walk of a company', () => {
    const seedThree = async (): Promise<[string, string, string]> => {
      await reset();
      const [oldest, middle, newest] = [await seedTicket(repository, (sequence += 1), { minutes: 1 }), await seedTicket(repository, (sequence += 1), { minutes: 2 }), await seedTicket(repository, (sequence += 1), { minutes: 3 })];
      await setCompanyTags(ACME, [CHURN]);
      return [newest, middle, oldest];
    };
    /** The real store, calling `beforeSecondWrite` once, inside the transaction of the second page, right before that page writes. */
    const withSecondWrite = (beforeSecondWrite: () => Promise<void>): TicketCompanyTagsStore => {
      let writes = 0;
      return {
        stateOf: (id) => store.stateOf(id),
        ticketsOf: (...args) => store.ticketsOf(...args),
        write: async (...args) => {
          writes += 1;
          if (writes === 2) await beforeSecondWrite();
          return store.write(...args);
        },
      };
    };
    const countingReads = (real: CompanyTagDirectory) => {
      const counter = {
        reads: 0,
        tagsOf: (productId: string, companyId: string) => {
          counter.reads += 1;
          return real.tagsOf(productId, companyId);
        },
      };
      return counter;
    };

    it('commits each page before the next one starts', async () => {
      const [newest, middle, oldest] = await seedThree();
      const seen: Record<string, string[]> = {};
      const observing = withSecondWrite(async () => {
        // Outside the page's transaction: the raw driver, with no session.
        seen['first page'] = [...(await companyTagIdsOf(newest)), ...(await companyTagIdsOf(middle))];
        seen['second page'] = await companyTagIdsOf(oldest);
      });
      expect(await refreshWith(new ProductsCompanyTagDirectory(assignments), observing).ofCompany(PRODUCT, ACME)).toEqual({ complete: true });
      expect(seen).toEqual({ 'first page': [CHURN, CHURN], 'second page': [] });
      expect(await companyTagIdsOf(oldest)).toEqual([CHURN]);
    });

    it('re-runs only the page of a write conflict: a busy ticket late in the walk never restarts it from the first page', async () => {
      const [newest, middle, oldest] = await seedThree();
      let concurrent = 0;
      const conflicting = withSecondWrite(async () => {
        concurrent += 1;
        await tickets.collection.updateOne({ _id: toBinary(oldest) }, { $set: { priority: 'URGENT' } }); // commits on its own, after this page's snapshot
      });
      const directory = countingReads(new ProductsCompanyTagDirectory(assignments));
      await refreshWith(directory, conflicting).ofCompany(PRODUCT, ACME);
      expect(concurrent).toBe(1);
      expect(directory.reads).toBe(4); // first page, second page twice (the conflict), the final read
      expect([await revisionOf(newest), await revisionOf(middle), await revisionOf(oldest)]).toEqual([1, 1, 1]);
      expect(await companyTagIdsOf(oldest)).toEqual([CHURN]);
    });

    it('rolls back only the page of a fault, and a retry of the task converges from the start, writing the same set', async () => {
      const [newest, middle, oldest] = await seedThree();
      let writes = 0;
      const faulty: TicketCompanyTagsStore = {
        stateOf: (id) => store.stateOf(id),
        ticketsOf: (...args) => store.ticketsOf(...args),
        write: async (...args) => {
          writes += 1;
          const written = await store.write(...args);
          if (writes === 2) throw new Error('the store went away after the write');
          return written;
        },
      };
      const real = new ProductsCompanyTagDirectory(assignments);
      await expect(refreshWith(real, faulty).ofCompany(PRODUCT, ACME)).rejects.toThrow('the store went away');
      expect([await companyTagIdsOf(newest), await companyTagIdsOf(middle), await companyTagIdsOf(oldest)]).toEqual([[CHURN], [CHURN], []]);
      expect(await revisionOf(oldest)).toBeUndefined();
      expect(await refreshWith(real).ofCompany(PRODUCT, ACME)).toEqual({ complete: true });
      for (const id of [newest, middle, oldest]) expect(await companyTagIdsOf(id)).toEqual([CHURN]);
    });

    it('does not lose a change of the tags during the walk, over pages already committed', async () => {
      const [newest, middle, oldest] = await seedThree();
      const held = gate();
      // Started OUTSIDE the page's transaction, so it commits on its own, while the page holds the set it read.
      const concurrent = (async () => {
        await held.opened;
        await setCompanyTags(ACME, [MIGRATION]);
      })();
      const changing = withSecondWrite(async () => {
        held.open();
        await concurrent;
      });
      expect(await refreshWith(new ProductsCompanyTagDirectory(assignments), changing).ofCompany(PRODUCT, ACME)).toEqual({ complete: true });
      for (const id of [newest, middle, oldest]) expect(await companyTagIdsOf(id)).toEqual([MIGRATION]);
    });

    it('stays in the tenant: a ticket of another tenant with the same product and company is neither walked nor written', async () => {
      const [newest] = await seedThree();
      const original = await tickets.collection.findOne({ _id: toBinary(newest) });
      const foreignId = toBinary('00000000-0000-7000-8000-0000000000fe');
      await tickets.collection.insertOne({ ...original, _id: foreignId, tenantId: toBinary(OTHER_TENANT_ID) } as never);
      await refreshWith(new ProductsCompanyTagDirectory(assignments)).ofCompany(PRODUCT, ACME);
      const foreign = await tickets.collection.findOne({ _id: foreignId } as never);
      expect(foreign?.['companyTagIds'] ?? []).toEqual([]);
      expect(foreign?.['companyTagsRevision']).toBeUndefined();
      expect(await companyTagIdsOf(newest)).toEqual([CHURN]);
    });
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
