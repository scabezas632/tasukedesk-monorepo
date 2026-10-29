import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { CompanySuggestionCriteria } from '../../../application/ports/company-suggestion.store.js';
import { CompanySuggestionSchema } from '../company-suggestion.schema.js';
import type { CompanySuggestionDoc } from '../company-suggestion.schema.js';
import { COMPANY_SUGGESTION_LIST_SORT, companySuggestionListFilter, MongoCompanySuggestionStore } from '../mongo-company-suggestion.store.js';
import { companySuggestionStoreContract } from './company-suggestion.store.contract.js';

describe('MongoCompanySuggestionStore', () => {
  let db: TestDatabase;
  let suggestions: Model<CompanySuggestionDoc>;
  let store: MongoCompanySuggestionStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    suggestions = db.connection.model<CompanySuggestionDoc>('CompanySuggestion', CompanySuggestionSchema);
    await suggestions.init();
    store = new MongoCompanySuggestionStore(scoped(suggestions));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await suggestions.deleteMany({});
  };

  companySuggestionStoreContract(() => Promise.resolve({ store, reset }));

  it('stores the domain once per tenant: the unique index refuses a second row of it', async () => {
    await reset();
    await store.record('acme.example.com', 2, '00000000-0000-7000-8000-000000000001');
    await expect(suggestions.create({ _id: toBinary('00000000-0000-7000-8000-000000000002'), tenantId: toBinary(TEST_TENANT_ID), domain: 'acme.example.com', contactCount: 1, dismissed: false })).rejects.toThrow(/duplicate key/);
  });

  it('answers no query at all when the position is not an id (the BSON conversion would throw)', () => {
    expect(companySuggestionListFilter({ includeDismissed: false, limit: 5, after: { contactCount: 3, id: 'x' } })).toBeUndefined();
  });

  // On data: on an empty collection every candidate costs the same and the pick says nothing.
  describe('indexes: the list is answered by the tenant, dismissal, count and id index, in order', () => {
    it.each<[string, CompanySuggestionCriteria]>([
      ['the first page', { includeDismissed: false, limit: 6 }],
      ['the first page with the dismissed ones', { includeDismissed: true, limit: 6 }],
      ['a later page', { includeDismissed: false, limit: 6, after: { contactCount: 20, id: '00000000-0000-7000-8000-000000000010' } }],
    ])('%s: an index scan, no collection scan, no blocking sort', async (_, criteria) => {
      await reset();
      for (let i = 1; i <= 60; i += 1) await store.record(`d${i}.example.com`, (i % 30) + 1, `00000000-0000-7000-8000-${i.toString(16).padStart(12, '0')}`);
      for (let i = 1; i <= 10; i += 1) await store.markDismissed(`d${i}.example.com`, true);
      const filter = companySuggestionListFilter(criteria);
      const explained = (await suggestions.collection.find({ ...filter, tenantId: toBinary(TEST_TENANT_ID) }, { sort: COMPANY_SUGGESTION_LIST_SORT, limit: criteria.limit }).explain('executionStats')) as {
        queryPlanner: { winningPlan: unknown };
      };
      const text = JSON.stringify(explained.queryPlanner.winningPlan);
      expect(text).toContain('tenantId_1_dismissed_1_contactCount_-1__id_1');
      expect(text).not.toContain('COLLSCAN');
      expect(text).not.toContain('"stage":"SORT"');
    });
  });
});
