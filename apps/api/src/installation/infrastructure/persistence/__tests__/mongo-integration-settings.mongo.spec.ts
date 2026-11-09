import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { INTEGRATION_SETTINGS_COLLECTION, IntegrationSettingSchema, MongoIntegrationSettings } from '../mongo-integration-settings.js';
import type { IntegrationSettingDoc } from '../mongo-integration-settings.js';

const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const OTHER = '00000000-0000-7000-8000-00000000ad02';
const FIRST = new Date('2026-10-20T10:00:00.000Z');
const LATER = new Date('2026-10-20T11:00:00.000Z');

/** ADR-0070 §8: `integration_settings`, one document per organization, on a real replica set. */
describe('MongoIntegrationSettings', () => {
  let db: TestDatabase;
  let model: Model<IntegrationSettingDoc>;
  let store: MongoIntegrationSettings;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<IntegrationSettingDoc>('IntegrationSetting', IntegrationSettingSchema);
    await model.init();
    store = new MongoIntegrationSettings(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });

  it('has nothing for an organization that never set it', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => store.contentInIntegrations())).toBeUndefined();
  });

  it('keeps the last value, its instant and its author in one document of its own collection', async () => {
    await inTenant(TEST_TENANT_ID, async () => {
      await store.configureContentInIntegrations(true, FIRST, ADMIN);
      await store.configureContentInIntegrations(false, LATER, OTHER);
      expect(await store.contentInIntegrations()).toEqual({ enabled: false, updatedAt: LATER, updatedBy: OTHER });
    });
    expect(model.collection.collectionName).toBe(INTEGRATION_SETTINGS_COLLECTION);
    expect(await model.countDocuments()).toBe(1);
  });

  it('keeps each organization apart', async () => {
    await inTenant(TEST_TENANT_ID, () => store.configureContentInIntegrations(true, FIRST, ADMIN));

    expect(await inTenant(OTHER_TENANT_ID, () => store.contentInIntegrations())).toBeUndefined();
  });

  it('takes two changes at the same time as one document', async () => {
    await inTenant(TEST_TENANT_ID, () => Promise.all([store.configureContentInIntegrations(true, FIRST, ADMIN), store.configureContentInIntegrations(true, LATER, OTHER)]));

    expect(await model.countDocuments()).toBe(1);
  });

  describe('the MCP clients (ADR-0103 §6), a subdocument of their own', () => {
    it('enables no client in an organization that never set the list, nor in a document written before it existed', async () => {
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpClients())).toBeUndefined();

      await inTenant(TEST_TENANT_ID, () => store.configureContentInIntegrations(true, FIRST, ADMIN));
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpClients())).toBeUndefined();
    });

    it('keeps the list with its own instant and author, and leaves the message content and the document\'s own instant and author as they were', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        await store.configureContentInIntegrations(true, FIRST, ADMIN);
        await store.configureMcpClients([{ client: 'slackbot' }], LATER, OTHER);

        expect(await store.mcpClients()).toEqual({ clients: [{ client: 'slackbot' }], updatedAt: LATER, updatedBy: OTHER });
        expect(await store.contentInIntegrations()).toEqual({ enabled: true, updatedAt: FIRST, updatedBy: ADMIN });
      });
      const raw = await model.collection.findOne({});
      expect(raw?.['updatedAt']).toEqual(FIRST);
      expect(raw?.['mcpClients']).toEqual({ value: [{ client: 'slackbot' }], updatedAt: LATER, updatedBy: toBinary(OTHER) });
      expect(await model.countDocuments()).toBe(1);
    });

    it('is left as it was when the message content changes', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        await store.configureMcpClients([{ client: 'slackbot' }], FIRST, ADMIN);
        await store.configureContentInIntegrations(false, LATER, OTHER);

        expect(await store.mcpClients()).toEqual({ clients: [{ client: 'slackbot' }], updatedAt: FIRST, updatedBy: ADMIN });
        expect(await store.contentInIntegrations()).toEqual({ enabled: false, updatedAt: LATER, updatedBy: OTHER });
      });
    });

    it('reads a document that holds only the list as the message content off, never set', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configureMcpClients([], FIRST, ADMIN));

      const raw = await model.collection.findOne({});
      expect(raw).not.toHaveProperty('contentInIntegrations');
      expect(raw).not.toHaveProperty('updatedAt');
      expect(await inTenant(TEST_TENANT_ID, () => store.contentInIntegrations())).toBeUndefined();
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpClients())).toEqual({ clients: [], updatedAt: FIRST, updatedBy: ADMIN });
    });

    it('keeps the entries of a client this build does not know (written by a newer one) across its own save, without enabling them here', async () => {
      // A newer build enabled a client this one does not know; the deployment was then rolled back to this build.
      await model.collection.insertOne({ tenantId: toBinary(TEST_TENANT_ID), mcpClients: { value: [{ client: 'slackbot' }, { client: 'future-client' }], updatedAt: FIRST, updatedBy: toBinary(ADMIN) } });

      await inTenant(TEST_TENANT_ID, async () => {
        expect(await store.mcpClients()).toEqual({ clients: [{ client: 'slackbot' }], updatedAt: FIRST, updatedBy: ADMIN });
        await store.configureMcpClients([{ client: 'claude' }], LATER, OTHER);
        expect(await store.mcpClients()).toEqual({ clients: [{ client: 'claude' }], updatedAt: LATER, updatedBy: OTHER });
      });

      const raw = await model.collection.findOne({});
      expect(raw?.['mcpClients']).toEqual({ value: [{ client: 'claude' }, { client: 'future-client' }], updatedAt: LATER, updatedBy: toBinary(OTHER) });
    });

    it('keeps each organization apart', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configureMcpClients([{ client: 'slackbot' }], FIRST, ADMIN));

      expect(await inTenant(OTHER_TENANT_ID, () => store.mcpClients())).toBeUndefined();
    });
  });
});
