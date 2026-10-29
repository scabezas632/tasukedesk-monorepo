import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { AgentNotification } from '../../../domain/agent-notification.js';
import { AGENT_NOTIFICATIONS_COLLECTION, AgentNotificationSchema } from '../agent-notification.schema.js';
import type { AgentNotificationDoc } from '../agent-notification.schema.js';
import { MongoAgentNotifications } from '../mongo-agent-notifications.js';
import { agentNotificationsContract } from './agent-notifications.contract.js';

describe('MongoAgentNotifications', () => {
  let db: TestDatabase;
  let model: Model<AgentNotificationDoc>;
  let store: MongoAgentNotifications;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AgentNotificationDoc>('AgentNotification', AgentNotificationSchema);
    await model.init();
    store = new MongoAgentNotifications(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  describe('contract', () =>
    agentNotificationsContract(() =>
      Promise.resolve({
        get store() { return store; },
        reset: async () => {
          await model.deleteMany({});
        },
      }),
    ));

  it(`purges a notice ${String(90)} days after it was made: a TTL index on expiresAt`, async () => {
    const indexes = await db.connection.collection(AGENT_NOTIFICATIONS_COLLECTION).indexes();
    expect(indexes.find((index) => JSON.stringify(index.key) === '{"expiresAt":1}')).toMatchObject({ expireAfterSeconds: 0 });
  });

  it('materializes a missing satisfactionRating as null on read', async () => {
    await model.deleteMany({});
    const at = new Date('2036-06-01T12:00:00.000Z');
    const noticeId = '00000000-0000-7000-8000-00000000f101';
    const recipientId = '00000000-0000-7000-8000-0000000000a1';
    // a row stored before satisfactionRating existed, written past the schema's typing
    await db.connection.db!.collection<{ _id: Binary; [field: string]: unknown }>(AGENT_NOTIFICATIONS_COLLECTION).insertOne({
      _id: toBinary(noticeId),
      tenantId: toBinary(TEST_TENANT_ID),
      recipientId: toBinary(recipientId),
      kind: 'TICKET_ASSIGNED',
      ticketId: toBinary('00000000-0000-7000-8000-0000000001f1'),
      ticketNumber: 'IBU-legacy',
      productId: toBinary('00000000-0000-7000-8000-0000000000e1'),
      sourceEventId: toBinary('00000000-0000-7000-8000-0000000003f1'),
      createdAt: at,
      readAt: null,
      expiresAt: new Date(at.getTime() + 90 * 24 * 60 * 60 * 1000),
    });
    const loaded = (await store.findOf(recipientId, noticeId)).unwrap();
    expect(loaded.satisfactionRating).toBeNull();
    expect((await store.page({ recipientId, limit: 1 }))[0]?.satisfactionRating).toBeNull();
  });

  it.each([
    ['reads a 0 as THUMBS, the only scale that has it', 0, 'THUMBS'],
    ['leaves the scale unknown for any other rating', 2, undefined],
  ])('a low-rating notice stored before satisfactionScale existed %s', async (_, rating, scale) => {
    await model.deleteMany({});
    const at = new Date('2036-06-01T12:00:00.000Z');
    const noticeId = '00000000-0000-7000-8000-00000000f102';
    const recipientId = '00000000-0000-7000-8000-0000000000a1';
    // a row stored before satisfactionScale existed, written past the schema's typing
    await db.connection.db!.collection<{ _id: Binary; [field: string]: unknown }>(AGENT_NOTIFICATIONS_COLLECTION).insertOne({
      _id: toBinary(noticeId),
      tenantId: toBinary(TEST_TENANT_ID),
      recipientId: toBinary(recipientId),
      kind: 'SATISFACTION_LOW_RATING',
      ticketId: toBinary('00000000-0000-7000-8000-0000000001f3'),
      ticketNumber: 'IBU-legacy-csat',
      productId: toBinary('00000000-0000-7000-8000-0000000000e1'),
      satisfactionRating: rating,
      sourceEventId: toBinary('00000000-0000-7000-8000-0000000003f3'),
      createdAt: at,
      readAt: null,
      expiresAt: new Date(at.getTime() + 90 * 24 * 60 * 60 * 1000),
    });
    expect((await store.findOf(recipientId, noticeId)).unwrap().satisfactionScale).toBe(scale);
    expect((await store.page({ recipientId, limit: 1 }))[0]?.satisfactionScale).toBe(scale);
  });

  it('round-trips satisfactionRating on SATISFACTION_LOW_RATING notices', async () => {
    await model.deleteMany({});
    const at = new Date('2036-06-01T12:00:00.000Z');
    const recipientId = '00000000-0000-7000-8000-0000000000a1';
    const notice = AgentNotification.create(
      {
        id: '00000000-0000-7000-8000-00000000f201',
        recipientId,
        kind: 'SATISFACTION_LOW_RATING',
        ticketId: '00000000-0000-7000-8000-0000000001f2',
        ticketNumber: 'IBU-csat',
        productId: '00000000-0000-7000-8000-0000000000e1',
        slaClock: null,
        bounceCode: null,
        satisfactionRating: 2,
        satisfactionScale: 'ONE_TO_FIVE',
        sourceEventId: '00000000-0000-7000-8000-0000000003f2',
      },
      at,
    );
    await store.add(notice);
    const loaded = (await store.findOf(recipientId, notice.id)).unwrap();
    expect(loaded.satisfactionRating).toBe(2);
    expect(loaded.satisfactionScale).toBe('ONE_TO_FIVE');
    expect((await store.page({ recipientId, limit: 1 }))[0]).toMatchObject({ kind: 'SATISFACTION_LOW_RATING', satisfactionRating: 2, satisfactionScale: 'ONE_TO_FIVE' });
  });

  // Plans are read on data, never on an empty collection (every candidate index costs the same there).
  it('reads a page and the unread notices through indexes that lead with the tenant and the recipient, never a scan', async () => {
    await model.deleteMany({});
    const at = new Date('2036-06-01T12:00:00.000Z');
    for (let n = 1; n <= 30; n += 1) {
      const hex = n.toString(16).padStart(2, '0');
      await store.add(
        AgentNotification.create(
          {
            id: `00000000-0000-7000-8000-0000000002${hex}`,
            recipientId: `00000000-0000-7000-8000-0000000000a${String(n % 3)}`,
            kind: 'TICKET_ASSIGNED',
            ticketId: `00000000-0000-7000-8000-0000000001${hex}`,
            ticketNumber: `IBU-${String(n)}`,
            productId: '00000000-0000-7000-8000-0000000000e1',
            slaClock: null,
            bounceCode: null,
            satisfactionRating: null,
            sourceEventId: `00000000-0000-7000-8000-0000000003${hex}`,
          },
          at,
        ),
      );
    }
    const find = vi.spyOn(model.collection, 'find');
    await store.page({ recipientId: '00000000-0000-7000-8000-0000000000a1', limit: 5, after: '00000000-0000-7000-8000-000000000220' });
    const [filter, options] = find.mock.calls[0] as unknown as [Record<string, unknown>, { sort: Record<string, 1 | -1> }];
    find.mockRestore();
    const explained = (await model.collection.find(filter).sort(options.sort).limit(5).explain('executionStats')) as { queryPlanner: { winningPlan: unknown }; executionStats: { totalDocsExamined: number } };
    const winner = JSON.stringify(explained.queryPlanner.winningPlan);
    expect(winner).toContain('"indexName":"tenantId_1_recipientId_1__id_-1"');
    expect(winner).not.toContain('"stage":"SORT"'); // the index gives the order
    expect(explained.executionStats.totalDocsExamined).toBeLessThanOrEqual(5); // only the page is read
  });
});
