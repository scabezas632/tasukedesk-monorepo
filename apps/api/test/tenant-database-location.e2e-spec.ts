import type { Connection } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import type { InProcessEventDispatcher } from '../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { EVENT_DISPATCHER } from '../src/shared/infrastructure/messaging/messaging.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { twoTenantWorld } from './support/two-tenant-world.js';

/**
 * The collections whose documents belong to a tenant and carry its `tenantId`, all of which the world fills for both tenants. The sentinel of the tenant
 * administration lock (`platform_admin_guard`) is written only when an admin is removed or a provider is created through its use case, which the world
 * never does; it goes through the same registry.
 */
const TENANT_COLLECTIONS = [
  'agents', 'api_keys', 'audit_entries', 'companies', 'contacts', 'counters', 'messages', 'outbox', 'product_groups', 'products', 'status_catalogs', 'teams',
  'tickets', 'topic_trees', 'workflows',
] as const;

/**
 * ADR-0030 §2: a tenant whose data lives in a database of its own, on the same cluster, with the same code and the same `tenantId` field. Tenant A stays in the
 * shared database; tenant B is created in its own one and everything it does goes there, through the use cases, the HTTP API and the dispatcher.
 */
describe('a tenant in a database of its own (ADR-0030 §2)', () => {
  const world = twoTenantWorld({ b: 'DATABASE' });
  let shared: Connection;
  let own: Connection;

  beforeAll(async () => {
    // Both apps deliver what their tenants recorded: B's events from B's outbox, into B's audit trail and inbox.
    for (const which of ['a', 'b'] as const) await world[which].app.get<InProcessEventDispatcher>(EVENT_DISPATCHER).drain();
    shared = world.dataOf('a');
    own = world.dataOf('b');
  });

  const count = (db: Connection, name: string, tenant: 'a' | 'b'): Promise<number> => db.collection(name).countDocuments({ tenantId: toBinary(world[tenant].tenantId) });

  it('is another database of the same cluster, apart from the shared one and the directory', () => {
    expect(own.name).not.toBe(shared.name);
    expect(own.name).not.toBe(`${shared.name}_directory`);
  });

  it.each(TENANT_COLLECTIONS)('keeps the %s of B in B\'s database, and none of them in the shared one', async (name) => {
    expect(await count(own, name, 'b')).toBeGreaterThan(0);
    expect(await count(shared, name, 'b')).toBe(0);
  });

  it.each(TENANT_COLLECTIONS)('never puts a document of A (or of no tenant) among the %s of B\'s database', async (name) => {
    expect(await count(shared, name, 'a')).toBeGreaterThan(0);
    expect(await own.collection(name).countDocuments({ tenantId: { $ne: toBinary(world.b.tenantId) } })).toBe(0);
  });

  it('keeps the inbox of B\'s events next to them, and only theirs', async () => {
    const eventsOf = async (db: Connection): Promise<Set<string>> => new Set((await db.collection('outbox').find({}, { projection: { _id: 1 } }).toArray()).map((row) => fromBinary(row._id as unknown as Binary)));
    const handledIn = async (db: Connection): Promise<string[]> => (await db.collection('inbox').find().toArray()).map((row) => fromBinary(row['eventId'] as Binary));
    const [ownEvents, sharedEvents] = [await eventsOf(own), await eventsOf(shared)];
    const ownHandled = await handledIn(own);
    expect(ownHandled.length).toBeGreaterThan(0);
    expect(ownHandled.filter((id) => !ownEvents.has(id))).toEqual([]);
    expect((await handledIn(shared)).filter((id) => !sharedEvents.has(id))).toEqual([]);
  });

  it('serves B through the app of either tenant from B\'s database: a credential of B reads its ticket through A\'s app', async () => {
    const { a, b } = world;
    const res = await a.http.get(`/v1/tickets/${b.ticketId}`).set(await world.tokenOf('b', b.bossId)).expect(200);
    expect((res.body as { id: string }).id).toBe(b.ticketId);
  });
});
