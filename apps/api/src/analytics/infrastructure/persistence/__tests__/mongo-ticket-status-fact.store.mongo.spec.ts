import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import {
  discardMark,
  otherStatusMark,
  STATUS_FACT_OTHER_PRODUCT,
  STATUS_FACT_PRODUCT,
  statusFactAt,
  statusFactTicket,
  statusMark,
  ticketStatusFactStoreContract,
} from '../../../application/ports/ticket-status-fact.store.contract.js';
import { activeBetweenFilter, measuredBetweenFilter, MongoTicketStatusFactStore } from '../mongo-ticket-status-fact.store.js';
import { TICKET_STATUS_FACTS_COLLECTION, TicketStatusFactSchema } from '../ticket-status-fact.schema.js';
import type { TicketStatusFactDoc } from '../ticket-status-fact.schema.js';

describe('MongoTicketStatusFactStore', () => {
  let db: TestDatabase;
  let model: Model<TicketStatusFactDoc>;
  let store: MongoTicketStatusFactStore;
  const raw = () => db.connection.collection(TICKET_STATUS_FACTS_COLLECTION);

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<TicketStatusFactDoc>('TicketStatusFact', TicketStatusFactSchema);
    await model.init();
    store = new MongoTicketStatusFactStore(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  describe('contract', () =>
    ticketStatusFactStoreContract(() =>
      Promise.resolve({
        get store() { return store; },
        reset: async () => {
          await model.deleteMany({});
        },
      }),
    ));

  describe('storage', () => {
    beforeEach(async () => {
      await model.deleteMany({});
    });

    it('stores ids as BSON UUIDs and only ids, categories, versions and instants', async () => {
      await store.recordMark(statusFactTicket(1), statusMark(1, 10), { ticketId: statusFactTicket(2) });
      const doc = await raw().findOne({ _id: toBinary(statusFactTicket(1)) } as never);
      for (const key of ['_id', 'tenantId', 'productId']) expect([key, (doc?.[key] as { sub_type?: number } | undefined)?.sub_type]).toEqual([key, 4]);
      expect(Object.keys(doc ?? {}).sort()).toEqual(['_id', 'excluded', 'marks', 'measuredFrom', 'measuredUntil', 'origin', 'productId', 'tenantId']);
      expect(fromBinary(doc?.['tenantId'])).toBe(TEST_TENANT_ID);
      const [mark] = doc?.['marks'] as Array<Record<string, unknown>>;
      expect(Object.keys(mark ?? {}).sort()).toEqual(['at', 'final', 'kind', 'productId', 'statusCategory', 'statusId', 'version']);
      expect(fromBinary(mark?.['productId'] as never)).toBe(STATUS_FACT_PRODUCT);
      expect((mark?.['statusId'] as { sub_type?: number }).sub_type).toBe(4);
      expect(doc?.['origin']).toMatchObject({ kind: 'MOVE' });
      expect(fromBinary((doc?.['origin'] as { ticketId: never }).ticketId)).toBe(statusFactTicket(2));
    });

    it('stores a mark without a product or a status as null, and a ticket without an origin as null', async () => {
      await store.recordMark(statusFactTicket(1), discardMark(1, 10));
      const doc = await raw().findOne({ _id: toBinary(statusFactTicket(1)) } as never);
      expect(doc).toMatchObject({ productId: null, origin: null, measuredFrom: null, excluded: false });
      expect(doc?.['marks']).toEqual([{ version: 1, at: statusFactAt(10), kind: 'DISCARDED', productId: null, statusId: null, statusCategory: null, final: false }]);
    });

    it('reads a row stored before groups as without group and alias, records an entry over it, and leaves it out of a group filter until then (ADR-0116 §15)', async () => {
      const group = '00000000-0000-7000-8000-0000000007d1';
      await store.recordMark(statusFactTicket(1), statusMark(1, 10));
      await raw().updateOne({ _id: toBinary(statusFactTicket(1)) }, { $unset: { groupId: '', aliasId: '' } });
      expect((await store.factOf(statusFactTicket(1))).unwrap()).toMatchObject({ groupId: null, aliasId: null });
      const listed = async () => {
        const ids: string[] = [];
        for await (const fact of store.streamMeasuredBetween(STATUS_FACT_PRODUCT, statusFactAt(0), statusFactAt(100), 10, { groupId: group })) ids.push(fact.ticketId);
        return ids;
      };
      expect(await listed()).toEqual([]);
      await store.recordEntry(statusFactTicket(1), { groupId: group, aliasId: group });
      expect(await listed()).toEqual([statusFactTicket(1)]);
    });

    it('converges when the same mark is delivered many times at once', async () => {
      await Promise.all(Array.from({ length: 12 }, () => store.recordMark(statusFactTicket(1), statusMark(1, 10), { ticketId: statusFactTicket(2) })));
      const fact = (await store.factOf(statusFactTicket(1))).unwrap();
      expect(fact.marks).toEqual([statusMark(1, 10)]);
      expect(fact).toMatchObject({ productId: STATUS_FACT_PRODUCT, measuredFrom: statusFactAt(10), measuredUntil: null, origin: { ticketId: statusFactTicket(2) } });
      expect(await model.countDocuments({})).toBe(1);
    });

    it('converges when different versions of one ticket are delivered at once, in any order, with the derived instants of the whole', async () => {
      const marks = [statusMark(1, 10), otherStatusMark(2, 11), statusMark(3, 12), otherStatusMark(4, 13), statusMark(5, 14, StatusCategory.CLOSED), statusMark(6, 15), discardMark(7, 16), statusMark(8, 17, StatusCategory.CLOSED)];
      for (const order of [[...marks], [...marks].reverse(), [3, 7, 1, 8, 5, 2, 6, 4].map((version) => marks[version - 1]!)]) {
        await model.deleteMany({});
        await Promise.all(order.flatMap((mark) => [store.recordMark(statusFactTicket(1), mark), store.recordMark(statusFactTicket(1), mark)]));
        const fact = (await store.factOf(statusFactTicket(1))).unwrap();
        expect(fact.marks).toEqual(marks);
        expect(fact).toMatchObject({ productId: STATUS_FACT_PRODUCT, measuredFrom: statusFactAt(10), measuredUntil: statusFactAt(17) });
      }
    });

    it('repairs the derived instants when a mark was already stored and the same event arrives again', async () => {
      await store.recordMark(statusFactTicket(1), statusMark(1, 10));
      await raw().updateOne({ _id: toBinary(statusFactTicket(1)) }, { $set: { measuredFrom: null, productId: null } });
      await store.recordMark(statusFactTicket(1), statusMark(1, 10));
      expect((await store.factOf(statusFactTicket(1))).unwrap()).toMatchObject({ productId: STATUS_FACT_PRODUCT, measuredFrom: statusFactAt(10) });
    });

    it('keeps an imported ticket excluded against marks delivered at the same time as the import', async () => {
      await store.recordMark(statusFactTicket(1), statusMark(1, 10));
      await Promise.all([store.recordMark(statusFactTicket(1), statusMark(2, 11)), store.markImported(statusFactTicket(1)), store.recordMark(statusFactTicket(1), statusMark(3, 12))]);
      await store.recordMark(statusFactTicket(1), statusMark(4, 13));
      expect((await store.factOf(statusFactTicket(1))).unwrap()).toMatchObject({ excluded: true, marks: [], productId: null, measuredFrom: null, measuredUntil: null });
    });
  });

  describe('the report query', () => {
    it('is served by the partial productId + measuredFrom index, examining only the documents measured before the end of the period', async () => {
      await model.deleteMany({});
      for (let n = 1; n <= 40; n += 1) await store.recordMark(statusFactTicket(n), statusMark(1, n));
      for (let n = 41; n <= 80; n += 1) await store.recordMark(statusFactTicket(n), statusMark(1, n - 40, StatusCategory.OPEN, STATUS_FACT_OTHER_PRODUCT));
      const filter = { tenantId: toBinary(TEST_TENANT_ID), ...measuredBetweenFilter(STATUS_FACT_PRODUCT, statusFactAt(5), statusFactAt(10)) };
      const explained = (await raw().find(filter as never).sort({ measuredFrom: 1 }).limit(51).explain('executionStats')) as {
        queryPlanner: unknown;
        executionStats: { totalDocsExamined: number; nReturned: number };
      };
      const plan = JSON.stringify(explained.queryPlanner);
      expect(plan).not.toContain('COLLSCAN');
      expect(plan).not.toContain('SORT"'); // the index order is the sort
      expect(plan).toContain('tenantId_1_productId_1_measuredFrom_1');
      expect(explained.executionStats.nReturned).toBe(9); // tickets 1..9 started before hour 10, all still running
      expect(explained.executionStats.totalDocsExamined).toBeLessThanOrEqual(9);
    });

    it('is served by the same index when it leaves out the tickets at rest', async () => {
      await model.deleteMany({});
      for (let n = 1; n <= 20; n += 1) await store.recordMark(statusFactTicket(n), statusMark(1, n));
      for (let n = 1; n <= 4; n += 1) await store.recordMark(statusFactTicket(n), statusMark(2, 4.5, StatusCategory.SOLVED));
      const filter = { tenantId: toBinary(TEST_TENANT_ID), ...activeBetweenFilter(STATUS_FACT_PRODUCT, statusFactAt(5), statusFactAt(10)) };
      const explained = (await raw().find(filter as never).sort({ measuredFrom: 1 }).limit(51).explain('executionStats')) as {
        queryPlanner: unknown;
        executionStats: { totalDocsExamined: number; nReturned: number };
      };
      const plan = JSON.stringify(explained.queryPlanner);
      expect(plan).not.toContain('COLLSCAN');
      expect(plan).not.toContain('SORT"');
      expect(plan).toContain('tenantId_1_productId_1_measuredFrom_1');
      expect(explained.executionStats.nReturned).toBe(5); // 5..9: the first four were solved before hour 5
      expect(explained.executionStats.totalDocsExamined).toBeLessThanOrEqual(9);
    });

    it('declares the index with the excluded: false partial filter, so an excluded ticket is never in it', async () => {
      const indexes = await raw().indexes();
      const index = indexes.find((entry) => entry.name === 'tenantId_1_productId_1_measuredFrom_1');
      expect(index?.key).toEqual({ tenantId: 1, productId: 1, measuredFrom: 1 });
      expect(index?.partialFilterExpression).toEqual({ excluded: false });
    });
  });
});
