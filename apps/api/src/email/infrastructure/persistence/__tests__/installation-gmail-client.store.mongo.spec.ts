import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import { installationGmailClientModelOf, MongoInstallationGmailClientStore } from '../installation-gmail-client.store.js';

/** ADR-0052 §5: the Gmail OAuth client saved from the panel, one per installation, in the directory database, its secret as sealed. */
describe('MongoInstallationGmailClientStore', () => {
  let db: TestDatabase;
  let store: MongoInstallationGmailClientStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    store = new MongoInstallationGmailClientStore(installationGmailClientModelOf(db.connection));
  });
  afterAll(async () => {
    await db.close();
  });

  it('has none, then keeps the last one saved, only one', async () => {
    expect(await store.get()).toBeUndefined();

    await store.put({ clientId: 'first', clientSecret: 'sealed-1' as SealedSecret, updatedAt: new Date('2026-10-12T10:00:00.000Z') });
    await store.put({ clientId: 'second', clientSecret: 'sealed-2' as SealedSecret, updatedAt: new Date('2026-10-12T11:00:00.000Z') });

    expect(await store.get()).toEqual({ clientId: 'second', clientSecret: 'sealed-2', updatedAt: new Date('2026-10-12T11:00:00.000Z') });
    expect(await db.connection.collection('installation_gmail_client').countDocuments()).toBe(1);
  });
});
