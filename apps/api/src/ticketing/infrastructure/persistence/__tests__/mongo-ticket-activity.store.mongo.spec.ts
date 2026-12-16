import type { Model } from 'mongoose';
import { ticketActivityEntrySchema } from '@tasuke/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoTicketActivityStore } from '../mongo-ticket-activity.store.js';
import { TICKET_ACTIVITY_COLLECTION, TicketActivitySchema } from '../ticket-activity.schema.js';
import type { TicketActivityDoc } from '../ticket-activity.schema.js';
import { activityEntry, activityEvent, activityTicket, ticketActivityStoreContract } from './ticket-activity.contract.js';

describe('MongoTicketActivityStore', () => {
  let db: TestDatabase;
  let model: Model<TicketActivityDoc>;
  let store: MongoTicketActivityStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<TicketActivityDoc>('TicketActivity', TicketActivitySchema);
    await model.init();
    store = new MongoTicketActivityStore(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  describe('contract', () =>
    ticketActivityStoreContract(() =>
      Promise.resolve({
        get store() { return store; },
        reset: async () => {
          await model.deleteMany({});
        },
      }),
    ));

  it('reads a stored MCP client that is no longer a known one as a fact with no mark, so the answer still validates (ADR-0156 §11)', async () => {
    await model.deleteMany({});
    await store.append([activityEntry(1, { actor: { type: 'AGENT', id: '00000000-0000-7000-8000-0000000005a1', viaMcpClient: 'claude' } })]);
    await model.collection.updateMany({}, { $set: { 'actor.viaMcpClient': 'retired-client' } });
    const [read] = await store.page({ ticketId: activityTicket(1), limit: 10, escalationIds: [] });
    expect(read?.actor).toStrictEqual({ type: 'AGENT', id: '00000000-0000-7000-8000-0000000005a1' });
  });

  it('keys a line by tenant, ticket and event with a unique index, so a concurrent duplicate can never be stored', async () => {
    const indexes = await db.connection.collection(TICKET_ACTIVITY_COLLECTION).indexes();
    expect(indexes.find((index) => JSON.stringify(index.key) === '{"tenantId":1,"ticketId":1,"eventId":1}')).toMatchObject({ unique: true });
  });

  it('stores ids as BSON UUIDs and nothing but ids, codes and the instant', async () => {
    await model.deleteMany({});
    await store.append([activityEntry(1, { fact: { type: 'ESCALATION_TAKEN', escalationId: activityTicket(9), teamId: activityTicket(8), agentId: activityTicket(7) } })]);
    const raw = await db.connection.collection(TICKET_ACTIVITY_COLLECTION).findOne({ eventId: toBinary(activityEvent(1)) });
    for (const key of ['tenantId', 'ticketId', 'eventId', 'escalationId']) expect([key, (raw?.[key] as { sub_type?: number } | undefined)?.sub_type]).toEqual([key, 4]);
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'actor', 'escalationId', 'eventId', 'facts', 'occurredAt', 'tenantId', 'ticketId', 'type']);
  });

  it('reads an SLA mark stored before the target travelled with no target', async () => {
    await model.deleteMany({});
    await store.append([activityEntry(1, { fact: { type: 'SLA_AT_RISK', clock: 'FIRST_RESPONSE', targetMinutes: 480 }, actor: { type: 'SYSTEM', id: null } })]);
    await db.connection.collection(TICKET_ACTIVITY_COLLECTION).updateOne({ eventId: toBinary(activityEvent(1)) }, { $unset: { 'facts.targetMinutes': '' } });
    const [line] = await store.page({ ticketId: activityTicket(1), limit: 50, escalationIds: [] });
    expect(line?.fact).toEqual({ type: 'SLA_AT_RISK', clock: 'FIRST_RESPONSE', targetMinutes: null });
  });

  it('round-trips SATISFACTION_RATED with enriched strings (ADR-0086 §8)', async () => {
    await model.deleteMany({});
    const surveyId = activityTicket(0xa1);
    const fact = {
      type: 'SATISFACTION_RATED' as const,
      surveyId,
      resolutionCycle: 1,
      rating: 0,
      scale: 'THUMBS' as const,
      reasonTexts: ['Slow reply'],
      comment: 'Took too long',
    };
    await store.append([activityEntry(1, { fact, actor: { type: 'SYSTEM', id: null } })]);
    const [line] = await store.page({ ticketId: activityTicket(1), limit: 50, escalationIds: [] });
    expect(line?.fact).toEqual(fact);
    const wire = {
      id: activityEvent(1),
      occurredAt: line!.occurredAt.toISOString(),
      actor: line!.actor,
      ...line!.fact,
    };
    expect(ticketActivityEntrySchema.parse(wire)).toEqual(wire);
  });

  it('reads a release stored before ADR-0071 as released by nobody (the system)', async () => {
    await model.deleteMany({});
    await store.append([activityEntry(1, { fact: { type: 'ESCALATION_RELEASED', escalationId: activityTicket(9), teamId: activityTicket(8), agentId: activityTicket(7), releasedBy: null }, actor: { type: 'SYSTEM', id: null } })]);
    await db.connection.collection(TICKET_ACTIVITY_COLLECTION).updateOne({ eventId: toBinary(activityEvent(1)) }, { $unset: { 'facts.releasedBy': '' } });
    const [line] = await store.page({ ticketId: activityTicket(1), limit: 50, escalationIds: [activityTicket(9)] });
    expect(line?.fact).toEqual({ type: 'ESCALATION_RELEASED', escalationId: activityTicket(9), teamId: activityTicket(8), agentId: activityTicket(7), releasedBy: null });
  });

  describe('a write that fails', () => {
    const failingWith = (error: object) => {
      const lines = scoped(model);
      vi.spyOn(lines, 'updateOne').mockRejectedValue(Object.assign(new Error('write failed'), error));
      return new MongoTicketActivityStore(lines);
    };

    it('leaves a duplicate key as it is, so the event is retried and the retry finds the line already there', async () => {
      const duplicate = { code: 11000 };
      await expect(failingWith(duplicate).append([activityEntry(1)])).rejects.toMatchObject(duplicate);
      await expect(failingWith(duplicate).append([activityEntry(1)])).rejects.not.toBeInstanceOf(PermanentHandlerError);
    });

    it('turns a write the server rejects on every attempt into a PermanentHandlerError with its code, and keeps the cause', async () => {
      const rejection = failingWith({ code: 121, name: 'MongoServerError' }).append([activityEntry(1)]);
      await expect(rejection).rejects.toBeInstanceOf(PermanentHandlerError);
      await expect(rejection).rejects.toMatchObject({ code: 121, cause: { code: 121 } });
    });

    it('leaves any other fault as it is (a network error is retried)', async () => {
      const rejection = failingWith({ name: 'MongoNetworkError' }).append([activityEntry(1)]);
      await expect(rejection).rejects.toMatchObject({ name: 'MongoNetworkError' });
      await expect(rejection).rejects.not.toBeInstanceOf(PermanentHandlerError);
    });
  });

  // Plans are read on data, never on an empty collection (every candidate index costs the same there).
  it('reads a page through the index that leads with the tenant and the ticket and ends in the order of the page, never a scan or a sort', async () => {
    await model.deleteMany({});
    for (let n = 1; n <= 60; n += 1) await store.append([activityEntry(n, { ticketId: activityTicket(n % 3) })]);
    const find = vi.spyOn(model.collection, 'find');
    await store.page({ ticketId: activityTicket(1), limit: 5, after: { occurredAt: activityEntry(40).occurredAt, eventId: activityEvent(40) }, escalationIds: [] });
    const [filter, options] = find.mock.calls[0] as unknown as [Record<string, unknown>, { sort: Record<string, 1 | -1> }];
    find.mockRestore();
    const explained = (await model.collection.find(filter).sort(options.sort).limit(5).explain('executionStats')) as { queryPlanner: { winningPlan: unknown }; executionStats: { totalDocsExamined: number } };
    const winner = JSON.stringify(explained.queryPlanner.winningPlan);
    expect(winner).toContain('"indexName":"tenantId_1_ticketId_1_occurredAt_-1_eventId_-1"');
    expect(winner).not.toContain('"stage":"SORT"'); // the index gives the order
    expect(explained.executionStats.totalDocsExamined).toBeLessThanOrEqual(5); // only the page is read
  });
});
