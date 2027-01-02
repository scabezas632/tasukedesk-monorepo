import { randomUUID } from 'node:crypto';
import type { Connection } from 'mongoose';
import type { TenantId } from '../src/shared/kernel/tenant-id.js';
import type { AgentAvatarStore } from '../src/identity/application/ports/agent-avatars.js';
import type { ArticleImageStore } from '../src/knowledge/application/ports/article-images.js';
import { ARTICLE_IMAGE_STORE } from '../src/knowledge/knowledge.tokens.js';
import type { WidgetLogoStore } from '../src/products/application/ports/widget-logos.js';
import { WIDGET_LOGO_STORE } from '../src/products/products.tokens.js';
import { AGENT_AVATAR_STORE } from '../src/identity/identity.tokens.js';
import type { AttachmentStore } from '../src/ticketing/application/ports/attachment.store.js';
import { ATTACHMENT_STORE } from '../src/ticketing/ticketing.tokens.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MONGO_CONNECTION, TENANT_MODELS } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../src/shared/infrastructure/persistence/tenant-models.js';
import { TENANT_FIELD } from '../src/shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { MigrationRunner } from '../src/shared/infrastructure/migrations/migration-runner.js';
import { MIGRATION_RUNNER } from '../src/shared/infrastructure/migrations/migrations.tokens.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import { Tenant } from '../src/tenancy/domain/tenant.js';
import type { ReservedTenantSlugs } from '../src/tenancy/domain/tenant.js';
import type { TenantRepository } from '../src/tenancy/domain/tenant.repository.js';
import { RESERVED_TENANT_SLUGS, TENANT_REPOSITORY } from '../src/tenancy/tenancy.tokens.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from './support/tenant.js';

/** One index as the store reports it: its collection and its key, in order (`{"tenantId":1,"_id":-1}`). */
interface StoredIndex {
  readonly collection: string;
  readonly key: string;
}

interface AllowedIndex extends StoredIndex {
  /** Why this index may lead with something other than the tenant (ADR-0030 §2). Required: an exception nobody can explain is a leak waiting to happen. */
  readonly reason: string;
}

const ID_KEY = '{"_id":1}';

/** Every collection's own `_id` index: ids are UUIDv7 unique in the whole installation (ADR-0030 §3), so a lookup by id is scoped by the filter the chokepoint adds. */
const idIndexOf = (collection: string): AllowedIndex => ({ collection, key: ID_KEY, reason: 'The _id index MongoDB creates on every collection: ids are unique across tenants (ADR-0030 §3).' });

/**
 * The ONLY indexes that may lead with something other than `tenantId` (ADR-0030 §2: «los índices compuestos empiezan por tenantId»). Each one names why. An index
 * missing here fails the audit, and an entry whose index no longer exists fails it too, so the list never outlives the reasons.
 */
const INDEX_ALLOWLIST: readonly AllowedIndex[] = [
  ...['academy_portals', 'agent_avatar_cleanups', 'agent_identity_providers', 'agent_notifications', 'agent_sign_ins', 'agents', 'api_keys', 'article_captions', 'article_editors', 'article_images', 'article_readings', 'article_showings', 'article_versions', 'article_videos', 'articles', 'attachments', 'automation_rule_orders', 'automation_rule_runs', 'automation_rule_tombstones', 'automation_rules', 'automation_example_seeds', 'automation_notice_rule_seeds', 'automation_ticket_tallies', 'automation_time_rule_applications', 'bulletins', 'canned_response_attachments', 'canned_responses', 'certificates', 'common_replies', 'companies', 'company_sla_policies', 'company_tags', 'company_suggestions', 'contacts', 'csat_survey_facts', 'custom_field_catalogs', 'custom_field_merges', 'custom_field_unifications', 'customer_subscriptions', 'data_retention', 'email_conversations', 'email_intake_failures', 'erasure_register', 'escalations', 'email_sent_replies', 'exam_attempts', 'exams', 'external_removals', 'field_requests', 'installation_settings', 'integration_settings', 'knowledge_settings', 'courses', 'learning_paths', 'learning_progress', 'linear_comment_links', 'linear_comment_refusals', 'linear_connections', 'linear_product_links', 'linear_ticket_issues', 'mailbox_connection_attempts', 'mailbox_sync', 'mcp_grants', 'mcp_signing_key_rings', 'messages', 'monitored_services', 'monitoring_alerts', 'monitoring_connections', 'monitoring_signals', 'organization_custom_field_catalogs', 'organization_report_dashboards', 'personal_access_tokens', 'personal_data_requests', 'portal_sessions', 'product_groups', 'product_signature_attachments', 'products', 'report_dashboard_seeds', 'report_dashboards', 'retention_settings', 'satisfaction_surveys', 'service_catalogs', 'slack_channel_bindings', 'slack_direct_messages', 'slack_home_views', 'slack_inbox', 'slack_note_echoes', 'slack_thread_cursors', 'slack_threads', 'status_catalogs', 'status_pages', 'support_mailboxes', 'system_notice_quotas', 'system_notices', 'tag_catalogs', 'teams', 'ticket_activity', 'ticket_event_counters', 'ticket_dependencies', 'ticket_dependency_facts', 'ticket_migrations', 'ticket_relations', 'ticket_search_settings', 'ticket_status_facts', 'tickets', 'topic_trees', 'widget_appearance_settings', 'workflow_canvas_layouts', 'workflows', 'zendesk_import_connections', 'zendesk_import_runs', 'zendesk_import_setups'].map(idIndexOf),
  // The GridFS content of the attachments (ADR-0049 §1): the driver creates these indexes itself; every file carries metadata.tenantId and the adapter (a listed
  // exception of the chokepoint) asks for it with the attachment id on every read and delete.
  ...['attachment_contents.files', 'attachment_contents.chunks'].map(idIndexOf),
  { collection: 'attachment_contents.files', key: '{"filename":1,"uploadDate":1}', reason: 'Created by the GridFS driver; the file name is the attachment id, never read without the tenant.' },
  { collection: 'attachment_contents.chunks', key: '{"files_id":1,"n":1}', reason: 'Created by the GridFS driver to read a file in order; reached only through a file of the tenant.' },
  // The GridFS content of the agents' images (ADR-0102 §2.4): the same driver indexes; every file carries metadata.tenantId and the adapter (a listed exception of
  // the chokepoint) asks for it with the file name on every read and delete.
  ...['agent_avatars.files', 'agent_avatars.chunks'].map(idIndexOf),
  { collection: 'agent_avatars.files', key: '{"filename":1,"uploadDate":1}', reason: 'Created by the GridFS driver; the file name is ids only, never read without the tenant.' },
  { collection: 'agent_avatars.chunks', key: '{"files_id":1,"n":1}', reason: 'Created by the GridFS driver to read a file in order; reached only through a file of the tenant.' },
  ...['widget_logos.files', 'widget_logos.chunks'].map(idIndexOf),
  { collection: 'widget_logos.files', key: '{"filename":1,"uploadDate":1}', reason: 'Created by the GridFS driver; the file name is a content hash and an id, never read without the tenant.' },
  { collection: 'widget_logos.chunks', key: '{"files_id":1,"n":1}', reason: 'Created by the GridFS driver to read a file in order; reached only through a file of the tenant.' },
  ...['article_images.files', 'article_images.chunks'].map(idIndexOf),
  { collection: 'article_images.files', key: '{"filename":1,"uploadDate":1}', reason: 'Created by the GridFS driver; the file name is the image id, never read without the tenant.' },
  { collection: 'article_images.chunks', key: '{"files_id":1,"n":1}', reason: 'Created by the GridFS driver to read a file in order; reached only through a file of the tenant.' },
  // ADR-0079 §4: an item of a Zendesk import run keeps the driver's ObjectId; it is reached by its run and Zendesk id, through indexes that lead with tenantId.
  { collection: 'zendesk_import_items', key: ID_KEY, reason: 'The _id index MongoDB creates: an item is never read by its own id, only by tenant, run and Zendesk id.' },
  { collection: 'counters', key: ID_KEY, reason: 'The key of a ticket counter is the string `{tenantId}:{prefix}` (counterKey): it embeds the tenant first.' },
  { collection: 'platform_admin_guard', key: ID_KEY, reason: 'One sentinel per tenant serializes its administration; its string _id embeds the tenant (lockTenantAdministration).' },
  // Not tenant-scoped by design: what one process runs for the whole installation. What the guards ask before any tenant is known (the tenants, the
  // keys of each, the panel sessions and the used provider tokens) lives in the directory database (ADR-0030 §3), outside this audit.
  // The relay's queue: the dispatcher claims across tenants and runs each event inside the tenant of its row (S1). No request reads it.
  { collection: 'outbox', key: ID_KEY, reason: 'Event ids are unique in the whole installation; the outbox is read by the dispatcher only, never by a request.' },
  { collection: 'outbox', key: '{"status":1,"nextAttemptAt":1}', reason: 'The claim of pending events: one dispatcher (relay) serves every tenant and runs each event in its own tenant.' },
  { collection: 'outbox', key: '{"status":1,"leaseExpiresAt":1}', reason: 'The reclaim of expired leases: one dispatcher (relay) serves every tenant, as for the claim.' },
  { collection: 'outbox', key: '{"aggregateType":1,"aggregateId":1,"aggregateVersion":1}', reason: 'Replay and debugging by aggregate id, which is unique across tenants; no request reads it.' },
  { collection: 'outbox', key: '{"occurredAt":-1}', reason: 'Alerting on FAILED events (partial index) for the operator of the installation, across tenants.' },
  { collection: 'mailbox_connection_attempts', key: '{"expiresAt":1}', reason: 'A TTL index must be single-field (MongoDB): it removes a mailbox connection attempt once it expired (ADR-0048 §2).' },
  { collection: 'system_notice_quotas', key: '{"expiresAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets a recipient a window after its last notice (ADR-0050 §4.5).' },
  { collection: 'mcp_authorization_codes', key: ID_KEY, reason: 'Keyed by the SHA-256 of a 256-bit random authorization code, unique across tenants; read through the chokepoint, which adds the tenant (ADR-0103 §4).' },
  { collection: 'mcp_authorization_codes', key: '{"expiresAt":1}', reason: 'A TTL index must be single-field (MongoDB): it removes an MCP authorization code a day after it expired (ADR-0103 §4).' },
  { collection: 'mcp_attachment_downloads', key: ID_KEY, reason: 'Keyed by the SHA-256 of a 256-bit random download token, unique across tenants; read through the chokepoint, which adds the tenant (ADR-0157 §5).' },
  { collection: 'mcp_attachment_downloads', key: '{"expiresAt":1}', reason: 'A TTL index must be single-field (MongoDB): it removes a single-use download link an hour after it expired (ADR-0157 §5).' },
  { collection: 'agent_invitations', key: ID_KEY, reason: 'Keyed by the SHA-256 of a 256-bit random link value, unique across tenants; read through the chokepoint, which adds the tenant (ADR-0069 §3).' },
  // Linear (ADR-0124). Each collection leads its own indexes with tenantId; these are the ones MongoDB requires otherwise.
  { collection: 'linear_connection_attempts', key: ID_KEY, reason: 'Keyed by the SHA-256 of a 256-bit random OAuth state, unique across tenants; read through the chokepoint, which adds the tenant (ADR-0124 §1).' },
  { collection: 'linear_connection_attempts', key: '{"expiresAt":1}', reason: 'A TTL index must be single-field (MongoDB): it removes a Linear connection attempt once it expired (ADR-0124 §1).' },
  { collection: 'linear_issue_state_changes', key: ID_KEY, reason: 'The _id index MongoDB creates: a change is never read by its own id, only by tenant and key (ADR-0124 §6).' },
  { collection: 'linear_issue_state_changes', key: '{"recordedAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets a Linear state change 30 days after it was acted on (ADR-0124 §6).' },
  { collection: 'linear_webhook_deliveries', key: ID_KEY, reason: 'The _id index MongoDB creates: a delivery is never read by its own id, only by tenant and Linear-Delivery id (ADR-0124 §7).' },
  { collection: 'linear_webhook_deliveries', key: '{"receivedAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets a Linear webhook delivery after its retention (ADR-0124 §7).' },
  { collection: 'agent_invitations', key: '{"expiresAt":1}', reason: 'A TTL index must be single-field (MongoDB): it removes an agent invitation once it expired (ADR-0069 §3).' },
  { collection: 'automation_rule_runs', key: '{"ranAt":1}', reason: 'A TTL index must be single-field (MongoDB): it deletes a run of an automation rule 90 days after it ran (ADR-0085 §7).' },
  { collection: 'article_editors', key: '{"until":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets who had an article of the academy open a minute after they last said so (ADR-0170 §1).' },
  { collection: 'monitoring_signals', key: '{"receivedAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets a signal of a monitoring tool seven days after it arrived (ADR-0173 §6).' },
  { collection: 'agent_notifications', key: '{"expiresAt":1}', reason: 'A TTL index must be single-field (MongoDB): it removes a personal notice 90 days after it was made (SP-17).' },
  { collection: 'slack_inbox', key: '{"receivedAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets the key of a Slack envelope a day after it arrived (ADR-0054 §1).' },
  { collection: 'slack_home_views', key: '{"lastOpenedAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets a Slack user 14 days after their last opening of the Home (ADR-0074 §5).' },
  { collection: 'slack_note_echoes', key: '{"rememberedAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets a note written from Slack a day later (SP-19).' },
  { collection: 'email_intake_failures', key: '{"expiresAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets the failed intake attempts of a message a week after the last one.' },
  { collection: 'migrations', key: ID_KEY, reason: 'The data migrations applied to this database (docs/14), keyed by the migration id: about the database, not about a tenant.' },
  // The scheduler's queue (ADR-0006): one runner claims due tasks across tenants and runs each in the tenant of its task. The dedupe index leads with tenantId.
  { collection: 'scheduled_tasks', key: ID_KEY, reason: 'Task ids are unique in the whole installation; the Scheduler port filters by them through the chokepoint.' },
  { collection: 'scheduled_tasks', key: '{"status":1,"runAt":1}', reason: 'The claim of due tasks: one runner serves every tenant and runs each task in its own tenant.' },
  { collection: 'scheduled_tasks', key: '{"status":1,"leaseUntil":1}', reason: 'The reclaim of expired leases: one runner serves every tenant, as for the claim.' },
  { collection: 'article_readings', key: '{"readAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets what a customer read after twelve months (ADR-0170 §10).' },
  { collection: 'exam_attempts', key: '{"answeredAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets each attempt at an exam after twelve months (ADR-0170 §10).' },
  { collection: 'article_showings', key: '{"hour":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets how many times an article was shown with the readings it is compared with (ADR-0170 §4).' },
  { collection: 'portal_returns', key: ID_KEY, reason: 'Keyed by the SHA-256 of a product or group id and the token it signed, unique across tenants; read through the chokepoint, which adds the tenant (ADR-0176 §4).' },
  { collection: 'portal_returns', key: '{"purgeAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets a token that let a customer into a portal once it expired (ADR-0176 §4).' },
  { collection: 'portal_sessions', key: '{"expiresAt":1}', reason: 'A TTL index must be single-field (MongoDB): it removes a session of a portal once it expired (ADR-0176 §5).' },
  { collection: 'scheduled_tasks', key: '{"purgeAt":1}', reason: 'A TTL index must be single-field (MongoDB): it removes completed and cancelled tasks after the retention.' },
  { collection: 'inbox', key: ID_KEY, reason: 'Keyed by consumer and event id, unique across tenants; written by the dispatcher inside the tenant of the event.' },
  { collection: 'inbox', key: '{"processedAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets processed events after the retention.' },
  // The audit projection is written by the dispatcher inside the tenant of each event. The one route that reads it (a quick reply's history, ADR-0080 §10) goes
  // through the chokepoint with an index that leads with tenantId; the reads below serve no route yet, and the first one that does must do the same.
  { collection: 'audit_entries', key: ID_KEY, reason: 'Keyed by the event id, unique across tenants; appended by the dispatcher inside the tenant of the event.' },
  {
    collection: 'audit_entries',
    key: '{"aggregateType":1,"aggregateId":1,"occurredAt":1,"_id":1}',
    reason: 'The timeline of an aggregate: no route reads the audit trail yet; the first read for a tenant must be scoped.',
  },
  { collection: 'audit_entries', key: '{"productId":1,"occurredAt":1}', reason: 'Audit by product: no route reads the audit trail yet; the first read for a tenant must be scoped.' },
  { collection: 'audit_entries', key: '{"actor.type":1,"actor.id":1,"occurredAt":1}', reason: 'Audit by actor: no route reads the audit trail yet; the first read for a tenant must be scoped.' },
];

/** Every index of every collection `connection` registered a model for AND of every collection that exists there, so an index created outside a schema is audited too. */
async function indexesOf(connection: Connection): Promise<StoredIndex[]> {
  const db = connection.db;
  if (db === undefined) throw new Error('The test app is not connected');
  const names = new Set([...Object.values(connection.models).map((model) => model.collection.collectionName), ...(await db.listCollections().toArray()).map((c) => c.name)]);
  const stored: StoredIndex[] = [];
  for (const collection of [...names].sort()) {
    for (const index of await db.collection(collection).indexes()) stored.push({ collection, key: JSON.stringify(index.key) });
  }
  return stored;
}

/**
 * The audit runs on every tenant location (ADR-0030 §2): the shared database, which the boot fills, and a database of its own, which gets its collections and
 * indexes when a tenant of it is first used. The same allowlist holds in both, so a location never gets an index the shared one would not be allowed.
 */
describe.each<[string, 'SHARED' | 'DATABASE']>([
  ['the shared database', 'SHARED'],
  ['a database of its own', 'DATABASE'],
])('index audit: every index leads with the tenant (ADR-0030 §2), in %s', (_, location) => {
  let testApp: TestApp;
  let stored: StoredIndex[];
  let sharedCollections: string[];

  beforeAll(async () => {
    testApp = await createTestApp(); // the boot creates every registered model's collection and indexes (MongoConnectionLifecycle)
    const connection = testApp.get<Connection>(MONGO_CONNECTION);
    sharedCollections = Object.values(connection.models).map((model) => model.collection.collectionName);
    // GridFS creates its collections and indexes on the first file: one is stored and deleted where the tenant lives, so they are audited too.
    const storeOnce = async (tenantId: TenantId): Promise<void> => {
      const store = testApp.app.get<AttachmentStore>(ATTACHMENT_STORE, { strict: false });
      const key = { tenantId, attachmentId: randomUUID() };
      await store.put(key, [Buffer.from('audit')], { contentType: 'text/plain' });
      await store.delete(key);
      const avatars = testApp.app.get<AgentAvatarStore>(AGENT_AVATAR_STORE, { strict: false });
      const avatar = { tenantId, agentId: randomUUID(), version: 1, storageId: randomUUID() };
      await avatars.put(avatar, { webp256: Uint8Array.of(1), webp64: Uint8Array.of(2) });
      await avatars.delete(avatar);
      const logos = testApp.app.get<WidgetLogoStore>(WIDGET_LOGO_STORE, { strict: false });
      await logos.delete(tenantId, await logos.put(tenantId, { bytes: Uint8Array.of(1), contentType: 'image/webp' }));
      const images = testApp.app.get<ArticleImageStore>(ARTICLE_IMAGE_STORE, { strict: false });
      const imageId = randomUUID();
      await images.put(tenantId, imageId, Uint8Array.of(1));
      await images.delete(tenantId, imageId);
    };
    if (location === 'SHARED') {
      await storeOnce(TEST_TENANT_ID);
      stored = await indexesOf(connection);
      return;
    }
    // A tenant in a database of its own, as the operator would create it (S10); its first use prepares that database.
    const database = `${testApp.dbName}_own`;
    expectOk(await testApp.get<TenantRepository>(TENANT_REPOSITORY).save(expectOk(Tenant.create({ id: OTHER_TENANT_ID, slug: 'own', name: 'Own Database', database }, testApp.get<ReservedTenantSlugs>(RESERVED_TENANT_SLUGS)))));
    await testApp.app.get<TenantContext>(TENANT_CONTEXT, { strict: false }).run(OTHER_TENANT_ID, () => testApp.app.get<TenantModels>(TENANT_MODELS, { strict: false }).ready());
    // The next boot migrates it like every organization location (docs/14): its `migrations` collection is audited too.
    await testApp.app.get<MigrationRunner>(MIGRATION_RUNNER, { strict: false }).run();
    await storeOnce(OTHER_TENANT_ID);
    stored = await indexesOf(connection.useDb(database, { useCache: true }));
  });
  afterAll(async () => {
    if (location === 'DATABASE') await testApp.app.get<Connection>(MONGO_CONNECTION, { strict: false }).useDb(`${testApp.dbName}_own`, { useCache: true }).dropDatabase();
    await testApp.close();
  });

  it('holds every collection of the tenants\' data, with the indexes of the shared database', () => {
    expect(sharedCollections.filter((collection) => !stored.some((index) => index.collection === collection))).toEqual([]);
  });

  const leadsWithTenant = (index: StoredIndex): boolean => Object.keys(JSON.parse(index.key) as Record<string, unknown>)[0] === TENANT_FIELD;
  const allowed = (index: StoredIndex): boolean => INDEX_ALLOWLIST.some((entry) => entry.collection === index.collection && entry.key === index.key);

  it('audits the indexes of every collection the app registers', () => {
    expect(stored.length).toBeGreaterThan(INDEX_ALLOWLIST.length); // the boot really created them: an empty store would pass everything
  });

  it('finds no index that neither leads with tenantId nor is allowed with a reason', () => {
    expect(stored.filter((index) => !leadsWithTenant(index) && !allowed(index))).toEqual([]);
  });

  it('keeps no allowance whose index is gone (or that leads with the tenant after all)', () => {
    expect(INDEX_ALLOWLIST.filter((entry) => !stored.some((index) => index.collection === entry.collection && index.key === entry.key) || leadsWithTenant(entry))).toEqual([]);
  });

  it('gives every allowance a reason, once', () => {
    expect(INDEX_ALLOWLIST.filter((entry) => entry.reason.trim().length < 20)).toEqual([]);
    expect(new Set(INDEX_ALLOWLIST.map((entry) => `${entry.collection} ${entry.key}`)).size).toBe(INDEX_ALLOWLIST.length);
  });
});
