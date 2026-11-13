import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { TICKET_DEPENDENCY_FACTS_COLLECTION, TicketDependencyFactSchema } from '../ticket-dependency-fact.schema.js';
import type { TicketDependencyFactDoc } from '../ticket-dependency-fact.schema.js';
import { MongoTicketDependencyFactStore, waitingFilter } from '../mongo-ticket-dependency-fact.store.js';
import { dependencyIds, factDependency, hoursAfter, openedAt, ORIGIN_PRODUCT, ticketDependencyFactStoreContract } from './ticket-dependency-fact.contract.js';

describe('MongoTicketDependencyFactStore', () => {
  let db: TestDatabase;
  let model: Model<TicketDependencyFactDoc>;
  let store: MongoTicketDependencyFactStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<TicketDependencyFactDoc>('TicketDependencyFact', TicketDependencyFactSchema);
    await model.init();
    store = new MongoTicketDependencyFactStore(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  describe('contract', () =>
    ticketDependencyFactStoreContract(() =>
      Promise.resolve({
        get store() { return store; },
        reset: async () => {
          await model.deleteMany({});
        },
      }),
    ));

  it('stores ids as BSON UUIDs and only ids, transition kinds, versions and instants', async () => {
    await model.deleteMany({});
    await store.record(dependencyIds(1), openedAt(1));
    const raw = await db.connection.collection(TICKET_DEPENDENCY_FACTS_COLLECTION).findOne({ _id: toBinary(factDependency(1)) } as never);
    for (const key of ['_id', 'tenantId', 'originTicketId', 'originProductId', 'dependentTicketId', 'dependentProductId']) expect([key, (raw?.[key] as { sub_type?: number } | undefined)?.sub_type]).toEqual([key, 4]);
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'closedAt', 'dependentProductId', 'dependentTicketId', 'openedAt', 'originProductId', 'originTicketId', 'tenantId', 'transitions'].sort());
    expect(raw?.['transitions']).toEqual([{ kind: 'OPENED', at: hoursAfter(1), version: 1 }]);
  });

  it('answers the dependencies of a period from the origin product openedAt index, never a collection scan', async () => {
    await model.deleteMany({});
    for (let n = 1; n <= 40; n += 1) await store.record(dependencyIds(n), openedAt(n));
    const filter = { tenantId: toBinary(TEST_TENANT_ID), ...waitingFilter(ORIGIN_PRODUCT, hoursAfter(5), hoursAfter(10)) };
    const plan = JSON.stringify(await db.connection.collection(TICKET_DEPENDENCY_FACTS_COLLECTION).find(filter as never).explain('queryPlanner'));
    expect(plan).not.toContain('COLLSCAN');
    expect(plan).toContain('tenantId_1_originProductId_1_openedAt_1');
  });
});
