import type { Connection } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { TENANT_FIELD } from '../src/shared/infrastructure/persistence/tenant-scoped-collection.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';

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
  ...['agent_sessions', 'agents', 'api_keys', 'companies', 'contacts', 'messages', 'products', 'status_catalogs', 'teams', 'tickets', 'topic_trees', 'workflows'].map(idIndexOf),
  { collection: 'counters', key: ID_KEY, reason: 'The key of a ticket counter is the string `{tenantId}:{prefix}` (counterKey): it embeds the tenant first.' },
  { collection: 'platform_admin_guard', key: ID_KEY, reason: 'One sentinel per tenant serializes its admin set; its string _id embeds the tenant (lockPlatformAdminSet).' },
  {
    collection: 'agent_sessions',
    key: '{"purgeAt":1}',
    reason: 'A TTL index must be single-field (MongoDB): it is the installation-wide purge of dead sessions, and no query reads by it.',
  },
  // Not tenant-scoped by design: what the guards ask before any tenant is known, or what one process runs for the whole installation.
  { collection: 'tenants', key: ID_KEY, reason: 'The tenants collection is the directory of tenants itself (ADR-0030 §3), not data of one tenant.' },
  { collection: 'tenants', key: '{"slug":1}', reason: 'A tenant slug is its subdomain: unique in the whole installation (ADR-0030 §7), looked up before any tenant is known.' },
  {
    collection: 'agent_used_tokens',
    key: ID_KEY,
    reason: 'The replay store of external agent tokens is installation-wide on purpose: a used jti of a provider is refused in every tenant (directory in S5).',
  },
  { collection: 'agent_used_tokens', key: '{"expiresAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets a used jti once no token can carry it.' },
  {
    collection: 'products',
    key: '{"customerIdentity.issuer":1}',
    reason: 'The issuer of customer tokens is unique in the whole installation (ADR-0030 §6): a token of one tenant’s product never serves another’s.',
  },
  {
    collection: 'products',
    key: '{"customerIdentity.allowedOrigins":1,"active":1}',
    reason: 'A browser preflight cannot name a product nor a tenant (ADR-0044): existsInAnyTenant answers yes/no until the S5 directory does.',
  },
  // The relay's queue: the dispatcher claims across tenants and runs each event inside the tenant of its row (S1). No request reads it.
  { collection: 'outbox', key: ID_KEY, reason: 'Event ids are unique in the whole installation; the outbox is read by the dispatcher only, never by a request.' },
  { collection: 'outbox', key: '{"status":1,"nextAttemptAt":1}', reason: 'The claim of pending events: one dispatcher (relay) serves every tenant and runs each event in its own tenant.' },
  { collection: 'outbox', key: '{"status":1,"leaseExpiresAt":1}', reason: 'The reclaim of expired leases: one dispatcher (relay) serves every tenant, as for the claim.' },
  { collection: 'outbox', key: '{"aggregateType":1,"aggregateId":1,"aggregateVersion":1}', reason: 'Replay and debugging by aggregate id, which is unique across tenants; no request reads it.' },
  { collection: 'outbox', key: '{"occurredAt":-1}', reason: 'Alerting on FAILED events (partial index) for the operator of the installation, across tenants.' },
  { collection: 'inbox', key: ID_KEY, reason: 'Keyed by consumer and event id, unique across tenants; written by the dispatcher inside the tenant of the event.' },
  { collection: 'inbox', key: '{"processedAt":1}', reason: 'A TTL index must be single-field (MongoDB): it forgets processed events after the retention.' },
  // The audit projection is written by the dispatcher inside the tenant of each event. NO route reads it yet: the first read that serves a tenant goes through the
  // chokepoint and leads its index with tenantId (then these entries go).
  { collection: 'audit_entries', key: ID_KEY, reason: 'Keyed by the event id, unique across tenants; appended by the dispatcher inside the tenant of the event.' },
  {
    collection: 'audit_entries',
    key: '{"aggregateType":1,"aggregateId":1,"occurredAt":1,"_id":1}',
    reason: 'The timeline of an aggregate: no route reads the audit trail yet; the first read for a tenant must be scoped.',
  },
  { collection: 'audit_entries', key: '{"productId":1,"occurredAt":1}', reason: 'Audit by product: no route reads the audit trail yet; the first read for a tenant must be scoped.' },
  { collection: 'audit_entries', key: '{"actor.type":1,"actor.id":1,"occurredAt":1}', reason: 'Audit by actor: no route reads the audit trail yet; the first read for a tenant must be scoped.' },
];

describe('index audit: every index leads with the tenant (ADR-0030 §2)', () => {
  let testApp: TestApp;
  let stored: StoredIndex[];

  beforeAll(async () => {
    testApp = await createTestApp(); // the boot creates every registered model's collection and indexes (MongoConnectionLifecycle)
    const connection = testApp.get<Connection>(MONGO_CONNECTION);
    const db = connection.db;
    if (db === undefined) throw new Error('The test app is not connected');
    // Every collection the app registered a model for AND every collection that exists, so an index created outside a schema is audited too.
    const names = new Set([...Object.values(connection.models).map((model) => model.collection.collectionName), ...(await db.listCollections().toArray()).map((c) => c.name)]);
    stored = [];
    for (const collection of [...names].sort()) {
      for (const index of await db.collection(collection).indexes()) stored.push({ collection, key: JSON.stringify(index.key) });
    }
  });
  afterAll(async () => {
    await testApp.close();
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
