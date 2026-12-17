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
const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false, reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false };
const SLACKBOT = { client: 'slackbot', ...OFF } as const;
const CLAUDE = { client: 'claude', ...OFF } as const;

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
        await store.configureMcpClients([SLACKBOT], LATER, OTHER);

        expect(await store.mcpClients()).toEqual({ clients: [SLACKBOT], updatedAt: LATER, updatedBy: OTHER });
        expect(await store.contentInIntegrations()).toEqual({ enabled: true, updatedAt: FIRST, updatedBy: ADMIN });
      });
      const raw = await model.collection.findOne({});
      expect(raw?.['updatedAt']).toEqual(FIRST);
      expect(raw?.['mcpClients']).toEqual({ value: [SLACKBOT], updatedAt: LATER, updatedBy: toBinary(OTHER) });
      expect(await model.countDocuments()).toBe(1);
    });

    it('is left as it was when the message content changes', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        await store.configureMcpClients([SLACKBOT], FIRST, ADMIN);
        await store.configureContentInIntegrations(false, LATER, OTHER);

        expect(await store.mcpClients()).toEqual({ clients: [SLACKBOT], updatedAt: FIRST, updatedBy: ADMIN });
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

    it('keeps the entries of a client this build does not know (written by a newer one) across its own save, with their flags, without enabling them here', async () => {
      // A newer build enabled a client this one does not know; the deployment was then rolled back to this build.
      await model.collection.insertOne({ tenantId: toBinary(TEST_TENANT_ID), mcpClients: { value: [{ client: 'slackbot' }, { client: 'future-client', internalNotes: true }], updatedAt: FIRST, updatedBy: toBinary(ADMIN) } });

      await inTenant(TEST_TENANT_ID, async () => {
        expect(await store.mcpClients()).toEqual({ clients: [SLACKBOT], updatedAt: FIRST, updatedBy: ADMIN });
        await store.configureMcpClients([CLAUDE], LATER, OTHER);
        expect(await store.mcpClients()).toEqual({ clients: [CLAUDE], updatedAt: LATER, updatedBy: OTHER });
      });

      const raw = await model.collection.findOne({});
      expect(raw?.['mcpClients']).toEqual({ value: [CLAUDE, { client: 'future-client', internalNotes: true }], updatedAt: LATER, updatedBy: toBinary(OTHER) });
    });

    it('keeps the content permissions of each client (ADR-0104 §7), and reads an entry stored before them, or without some of them, as off kind by kind', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configureMcpClients([{ ...CLAUDE, conversation: true, escalationDialogue: true }], FIRST, ADMIN));
      expect((await model.collection.findOne({}))?.['mcpClients']?.value).toEqual([{ ...CLAUDE, conversation: true, escalationDialogue: true }]);
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpClients())).toEqual({ clients: [{ ...CLAUDE, conversation: true, escalationDialogue: true }], updatedAt: FIRST, updatedBy: ADMIN });

      await model.collection.updateOne({}, { $set: { 'mcpClients.value': [{ client: 'claude', ticketData: true }, { client: 'slackbot' }] } });
      expect((await inTenant(TEST_TENANT_ID, () => store.mcpClients()))?.clients).toEqual([{ ...CLAUDE, ticketData: true }, SLACKBOT]);
    });

    it('keeps the attachments permission of each client (ADR-0157 §1), and reads an entry stored without it as off, with no migration', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configureMcpClients([{ ...CLAUDE, attachments: true, internalNotes: true }], FIRST, ADMIN));
      expect((await model.collection.findOne({}))?.['mcpClients']?.value).toEqual([{ ...CLAUDE, attachments: true, internalNotes: true }]);
      expect((await inTenant(TEST_TENANT_ID, () => store.mcpClients()))?.clients).toEqual([{ ...CLAUDE, attachments: true, internalNotes: true }]);

      await model.collection.updateOne({}, { $set: { 'mcpClients.value': [{ client: 'claude', internalNotes: true }, { client: 'slackbot' }] } });
      expect((await inTenant(TEST_TENANT_ID, () => store.mcpClients()))?.clients).toEqual([{ ...CLAUDE, internalNotes: true }, SLACKBOT]);
    });

    it('keeps the reply permission of each client (ADR-0153 §5), and reads an entry stored without it as off, with no migration', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configureMcpClients([{ ...CLAUDE, reply: true }, SLACKBOT], FIRST, ADMIN));
      expect((await model.collection.findOne({}))?.['mcpClients']?.value).toEqual([{ ...CLAUDE, reply: true }, SLACKBOT]);
      expect((await inTenant(TEST_TENANT_ID, () => store.mcpClients()))?.clients).toEqual([{ ...CLAUDE, reply: true }, SLACKBOT]);

      await model.collection.updateOne({}, { $set: { 'mcpClients.value': [{ client: 'claude', conversation: true }, { client: 'slackbot' }] } });
      expect((await inTenant(TEST_TENANT_ID, () => store.mcpClients()))?.clients).toEqual([{ ...CLAUDE, conversation: true }, SLACKBOT]);
    });

    it('keeps the four action groups of each client (ADR-0156 §8), and reads an entry stored with only reply, or without some of them, as off group by group', async () => {
      const groups = { editTicket: true, internalNote: false, escalate: true, linearIssue: false };
      await inTenant(TEST_TENANT_ID, () => store.configureMcpClients([{ ...CLAUDE, reply: true, ...groups }, SLACKBOT], FIRST, ADMIN));
      expect((await model.collection.findOne({}))?.['mcpClients']?.value).toEqual([{ ...CLAUDE, reply: true, ...groups }, SLACKBOT]);
      expect((await inTenant(TEST_TENANT_ID, () => store.mcpClients()))?.clients).toEqual([{ ...CLAUDE, reply: true, ...groups }, SLACKBOT]);

      await model.collection.updateOne({}, { $set: { 'mcpClients.value': [{ client: 'claude', reply: true }, { client: 'slackbot' }, { client: 'chatgpt', linearIssue: true }] } });
      expect((await inTenant(TEST_TENANT_ID, () => store.mcpClients()))?.clients).toEqual([{ ...CLAUDE, reply: true }, SLACKBOT, { ...OFF, client: 'chatgpt', linearIssue: true }]);
    });

    it('keeps each organization apart', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configureMcpClients([SLACKBOT], FIRST, ADMIN));

      expect(await inTenant(OTHER_TENANT_ID, () => store.mcpClients())).toBeUndefined();
    });
  });

  describe('the MCP content delegation (ADR-0104 §7), a subdocument of its own', () => {
    it('is not set in an organization that never set it, nor in a document written before it existed', async () => {
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpContentDelegation())).toBeUndefined();

      await inTenant(TEST_TENANT_ID, () => store.configureMcpClients([CLAUDE], FIRST, ADMIN));
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpContentDelegation())).toBeUndefined();
    });

    it('keeps the last value with its own instant and author, as { value, updatedAt, updatedBy }, and leaves every other setting as it was', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        await store.configureContentInIntegrations(true, FIRST, ADMIN);
        await store.configureMcpClients([CLAUDE], FIRST, ADMIN);
        await store.configureMcpContentDelegation(true, FIRST, ADMIN);
        await store.configureMcpContentDelegation(false, LATER, OTHER);

        expect(await store.mcpContentDelegation()).toEqual({ value: false, updatedAt: LATER, updatedBy: OTHER });
        expect(await store.mcpClients()).toEqual({ clients: [CLAUDE], updatedAt: FIRST, updatedBy: ADMIN });
        expect(await store.contentInIntegrations()).toEqual({ enabled: true, updatedAt: FIRST, updatedBy: ADMIN });
      });
      expect((await model.collection.findOne({}))?.['mcpContentByProductAdmins']).toEqual({ value: false, updatedAt: LATER, updatedBy: toBinary(OTHER) });
      expect(await model.countDocuments()).toBe(1);
    });

    it('keeps each organization apart', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configureMcpContentDelegation(true, FIRST, ADMIN));

      expect(await inTenant(OTHER_TENANT_ID, () => store.mcpContentDelegation())).toBeUndefined();
    });
  });

  describe('the MCP actions delegation (ADR-0153 §5), a subdocument of its own, apart from the content delegation', () => {
    it('is not set in an organization that never set it, nor in a document that only holds the content delegation', async () => {
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpActionsDelegation())).toBeUndefined();

      await inTenant(TEST_TENANT_ID, () => store.configureMcpContentDelegation(true, FIRST, ADMIN));
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpActionsDelegation())).toBeUndefined();
    });

    it('keeps the last value as { value, updatedAt, updatedBy } and leaves the content delegation as it was', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        await store.configureMcpContentDelegation(true, FIRST, ADMIN);
        await store.configureMcpActionsDelegation(true, FIRST, ADMIN);
        await store.configureMcpActionsDelegation(false, LATER, OTHER);

        expect(await store.mcpActionsDelegation()).toEqual({ value: false, updatedAt: LATER, updatedBy: OTHER });
        expect(await store.mcpContentDelegation()).toEqual({ value: true, updatedAt: FIRST, updatedBy: ADMIN });
      });
      expect((await model.collection.findOne({}))?.['mcpActionsByProductAdmins']).toEqual({ value: false, updatedAt: LATER, updatedBy: toBinary(OTHER) });
      expect(await model.countDocuments()).toBe(1);
    });

    it('keeps each organization apart', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configureMcpActionsDelegation(true, FIRST, ADMIN));

      expect(await inTenant(OTHER_TENANT_ID, () => store.mcpActionsDelegation())).toBeUndefined();
    });
  });

  describe('the MCP reply limit (ADR-0153 §7), a subdocument of its own', () => {
    it('is not set in an organization that never set it', async () => {
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpReplyLimit())).toBeUndefined();

      await inTenant(TEST_TENANT_ID, () => store.configureMcpClients([CLAUDE], FIRST, ADMIN));
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpReplyLimit())).toBeUndefined();
    });

    it('keeps the last value as { value, updatedAt, updatedBy } and leaves every other setting as it was', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        await store.configureMcpClients([CLAUDE], FIRST, ADMIN);
        await store.configureMcpReplyLimit(50, FIRST, ADMIN);
        await store.configureMcpReplyLimit(5, LATER, OTHER);

        expect(await store.mcpReplyLimit()).toEqual({ value: 5, updatedAt: LATER, updatedBy: OTHER });
        expect(await store.mcpClients()).toEqual({ clients: [CLAUDE], updatedAt: FIRST, updatedBy: ADMIN });
      });
      expect((await model.collection.findOne({}))?.['mcpReplyLimitPerHour']).toEqual({ value: 5, updatedAt: LATER, updatedBy: toBinary(OTHER) });
      expect(await model.countDocuments()).toBe(1);
    });

    it('keeps each organization apart', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configureMcpReplyLimit(50, FIRST, ADMIN));

      expect(await inTenant(OTHER_TENANT_ID, () => store.mcpReplyLimit())).toBeUndefined();
    });
  });

  describe('the MCP action limit (ADR-0156 §10), a subdocument of its own', () => {
    it('is not set in an organization that never set it, nor in a document written before it existed, and the reply limit is left alone', async () => {
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpActionLimit())).toBeUndefined();

      await inTenant(TEST_TENANT_ID, () => store.configureMcpReplyLimit(50, FIRST, ADMIN));
      expect(await inTenant(TEST_TENANT_ID, () => store.mcpActionLimit())).toBeUndefined();
    });

    it('keeps the last value as { value, updatedAt, updatedBy } and leaves every other setting, the reply limit included, as it was', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        await store.configureMcpClients([CLAUDE], FIRST, ADMIN);
        await store.configureMcpReplyLimit(50, FIRST, ADMIN);
        await store.configureMcpActionLimit(200, FIRST, ADMIN);
        await store.configureMcpActionLimit(5, LATER, OTHER);

        expect(await store.mcpActionLimit()).toEqual({ value: 5, updatedAt: LATER, updatedBy: OTHER });
        expect(await store.mcpReplyLimit()).toEqual({ value: 50, updatedAt: FIRST, updatedBy: ADMIN });
        expect(await store.mcpClients()).toEqual({ clients: [CLAUDE], updatedAt: FIRST, updatedBy: ADMIN });
      });
      expect((await model.collection.findOne({}))?.['mcpActionLimitPerHour']).toEqual({ value: 5, updatedAt: LATER, updatedBy: toBinary(OTHER) });
      expect(await model.countDocuments()).toBe(1);
    });

    it('keeps each organization apart', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configureMcpActionLimit(50, FIRST, ADMIN));

      expect(await inTenant(OTHER_TENANT_ID, () => store.mcpActionLimit())).toBeUndefined();
    });
  });

  describe('the personal access tokens switch (ADR-0131 §4), a subdocument of its own', () => {
    it('is not set in an organization that never set it, nor in a document written before it existed', async () => {
      expect(await inTenant(TEST_TENANT_ID, () => store.personalAccessTokens())).toBeUndefined();

      await inTenant(TEST_TENANT_ID, () => store.configureMcpClients([CLAUDE], FIRST, ADMIN));
      expect(await inTenant(TEST_TENANT_ID, () => store.personalAccessTokens())).toBeUndefined();
    });

    it('keeps the last value with its own instant and author, as { value, updatedAt, updatedBy }, and leaves every other setting as it was', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        await store.configureContentInIntegrations(true, FIRST, ADMIN);
        await store.configureMcpContentDelegation(true, FIRST, ADMIN);
        await store.configurePersonalAccessTokens(true, FIRST, ADMIN);
        await store.configurePersonalAccessTokens(false, LATER, OTHER);

        expect(await store.personalAccessTokens()).toEqual({ enabled: false, updatedAt: LATER, updatedBy: OTHER });
        expect(await store.mcpContentDelegation()).toEqual({ value: true, updatedAt: FIRST, updatedBy: ADMIN });
        expect(await store.contentInIntegrations()).toEqual({ enabled: true, updatedAt: FIRST, updatedBy: ADMIN });
      });
      expect((await model.collection.findOne({}))?.['personalAccessTokens']).toEqual({ value: false, updatedAt: LATER, updatedBy: toBinary(OTHER) });
      expect(await model.countDocuments()).toBe(1);
    });

    it('keeps each organization apart', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configurePersonalAccessTokens(true, FIRST, ADMIN));

      expect(await inTenant(OTHER_TENANT_ID, () => store.personalAccessTokens())).toBeUndefined();
    });
  });

  describe('the Slack direct messages switch (ADR-0140 §5), a subdocument of its own', () => {
    it('is not set in an organization that never set it, nor in a document written before it existed', async () => {
      expect(await inTenant(TEST_TENANT_ID, () => store.slackDirectMessages())).toBeUndefined();

      await inTenant(TEST_TENANT_ID, () => store.configurePersonalAccessTokens(true, FIRST, ADMIN));
      expect(await inTenant(TEST_TENANT_ID, () => store.slackDirectMessages())).toBeUndefined();
    });

    it('keeps the last value with its own instant and author, as { value, updatedAt, updatedBy }, and leaves every other setting as it was', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        await store.configureContentInIntegrations(true, FIRST, ADMIN);
        await store.configurePersonalAccessTokens(true, FIRST, ADMIN);
        await store.configureSlackDirectMessages(true, FIRST, ADMIN);
        await store.configureSlackDirectMessages(false, LATER, OTHER);

        expect(await store.slackDirectMessages()).toEqual({ enabled: false, updatedAt: LATER, updatedBy: OTHER });
        expect(await store.personalAccessTokens()).toEqual({ enabled: true, updatedAt: FIRST, updatedBy: ADMIN });
        expect(await store.contentInIntegrations()).toEqual({ enabled: true, updatedAt: FIRST, updatedBy: ADMIN });
      });
      expect((await model.collection.findOne({}))?.['slackDirectMessages']).toEqual({ value: false, updatedAt: LATER, updatedBy: toBinary(OTHER) });
      expect(await model.countDocuments()).toBe(1);
    });

    it('keeps each organization apart', async () => {
      await inTenant(TEST_TENANT_ID, () => store.configureSlackDirectMessages(true, FIRST, ADMIN));

      expect(await inTenant(OTHER_TENANT_ID, () => store.slackDirectMessages())).toBeUndefined();
    });
  });
});
