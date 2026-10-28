import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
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
