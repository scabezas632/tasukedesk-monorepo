import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { SearchUnavailableError } from '../../../../shared/infrastructure/persistence/search-unavailable.js';
import { TenantModels } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import { TenantContext } from '../../../../shared/infrastructure/tenancy/tenant-context.js';
import type { DataLocation } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import { MongoSearchIndexCatalog } from '../mongo-search-index-catalog.js';
import { MESSAGES_SEARCH_INDEX } from '../message-search-index.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { TICKETS_SEARCH_INDEX } from '../ticket-search-index.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

/** ADR-0082 §2, §6: on a MongoDB without Atlas Search (mongodb-memory-server, like Community) the catalog says so instead of failing. */
describe('MongoSearchIndexCatalog on a store without Atlas Search', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let messages: Model<MessageDoc>;
  let catalog: MongoSearchIndexCatalog;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    await tickets.init();
    messages = db.connection.model<MessageDoc>('Message', MessageSchema);
    await messages.init();
    catalog = new MongoSearchIndexCatalog(tickets, messages);
  });
  afterAll(async () => {
    await db.close();
  });

  it('is not available', async () => {
    expect(await catalog.available()).toBe(false);
  });

  it.each([TICKETS_SEARCH_INDEX, MESSAGES_SEARCH_INDEX])('reads the $name index as missing, without throwing', async (index) => {
    expect(await catalog.status(index.name)).toBe('missing');
  });

  it.each([TICKETS_SEARCH_INDEX, MESSAGES_SEARCH_INDEX])('refuses to ensure the $name index with SearchUnavailableError', async (index) => {
    await expect(catalog.ensure(index)).rejects.toBeInstanceOf(SearchUnavailableError);
  });

  describe('over the tickets of the tenant location (ADR-0030 §2)', () => {
    const shared = {
      locationOfTenant: (): Promise<DataLocation> => Promise.resolve({ kind: 'SHARED' }),
      databaseLocations: (): Promise<DataLocation[]> => Promise.resolve([]),
    };
    const tenants = new TenantContext(); // the real context, which fails closed (the tests' one falls back to TEST_TENANT_ID)
    let located: MongoSearchIndexCatalog;

    beforeAll(() => {
      const models = new TenantModels(db.connection, db.directory, tenants, shared);
      located = new MongoSearchIndexCatalog(models.model<TicketDoc>('Ticket', TicketSchema), models.model<MessageDoc>('Message', MessageSchema));
    });

    it('fails closed outside a tenant: it never guesses whose tickets', async () => {
      await expect(located.available()).rejects.toThrow();
    });

    it('asks the store where the tenant in context lives', async () => {
      expect(await tenants.run(TEST_TENANT_ID, () => located.available())).toBe(false);
      expect(await tenants.run(TEST_TENANT_ID, () => located.status(TICKETS_SEARCH_INDEX.name))).toBe('missing');
      expect(await tenants.run(TEST_TENANT_ID, () => located.status(MESSAGES_SEARCH_INDEX.name))).toBe('missing');
    });
  });
});
