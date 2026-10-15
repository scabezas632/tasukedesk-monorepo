import type { Connection } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { DEFAULT_TENANT_ID, DEFAULT_TENANT_SLUG } from '../src/shared/infrastructure/tenancy/default-tenant.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { RESERVED_TENANT_SLUGS } from '../src/tenancy/tenancy.tokens.js';
import type { ReservedTenantSlugs } from '../src/tenancy/domain/tenant.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME } from './support/ticketing-world.js';

/**
 * ADR-0030, single mode: every request is resolved to the default tenant by the guard that authenticates it, and that tenant travels on the actor to every event,
 * outbox row and audit entry the request causes. The middleware opens the context, the guard stamps it, the dispatcher runs the audit projection inside it.
 */
describe('the default tenant through the app (single mode)', () => {
  // The installation's own reserved subdomains (`TENANT_RESERVED_SLUGS`), through the typed configuration: the process environment is never touched.
  const world = configurationWorld({ tenancy: { reservedSlugs: ['acme-reserved', 'globex-reserved'] } }); // its `root` is a platform admin
  const { w } = world;

  /** The tenants of the outbox rows of one type and aggregate, and of their audit entries once delivered. */
  const tenantsOf = async (type: string, aggregateId: string): Promise<{ outbox: string[]; audit: string[] }> => {
    await w.dispatcher.drain();
    const rows = await w.connection.collection('outbox').find({ type, aggregateId: toBinary(aggregateId) }).toArray();
    const entries = await w.connection.collection('audit_entries').find({ eventType: type, aggregateId: toBinary(aggregateId) }).toArray();
    const tenant = (doc: Record<string, unknown>): string => fromBinary(doc['tenantId'] as Binary);
    return { outbox: rows.map(tenant), audit: entries.map(tenant) };
  };

  it('exists from the boot: the seeder created its row in the directory database (ADR-0030 §3), active and in the shared location', async () => {
    expect(await w.connection.collection('tenants').countDocuments()).toBe(0); // not among the tenants' data
    const directory = w.app.get<Connection>(DIRECTORY_CONNECTION);
    expect(directory.name).toBe(`${w.app.dbName}_directory`);
    const rows = await directory.collection('tenants').find({}).toArray();
    expect(rows.map((row) => ({ id: fromBinary(row._id as unknown as Binary), slug: row['slug'] as unknown, name: row['name'] as unknown, status: row['status'] as unknown, location: row['location'] as unknown }))).toEqual([
      { id: DEFAULT_TENANT_ID, slug: DEFAULT_TENANT_SLUG, name: 'Default organization', status: 'ACTIVE', location: { kind: 'SHARED' } },
    ]);
  });

  it('reserves the subdomains the configuration adds, on top of the built-in ones and the default tenant’s own', () => {
    const reserved = w.app.get<ReservedTenantSlugs>(RESERVED_TENANT_SLUGS);
    expect(['acme-reserved', 'globex-reserved', 'www', DEFAULT_TENANT_SLUG].map((slug) => reserved.has(slug))).toEqual([true, true, true, true]);
    expect(reserved.has('initech')).toBe(false);
  });

  it('stamps it for a customer (ContactAuthGuard): the ticket they open is recorded in it', async () => {
    const { id } = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string };
    expect(await tenantsOf('ticketing.ticket-opened', id)).toEqual({ outbox: [DEFAULT_TENANT_ID], audit: [DEFAULT_TENANT_ID] });
  });

  it('stamps it for a service (ApiKeyGuard): the ticket its backend opens is recorded in it', async () => {
    const { id } = (await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201)).body as { id: string };
    expect(await tenantsOf('ticketing.ticket-opened', id)).toEqual({ outbox: [DEFAULT_TENANT_ID], audit: [DEFAULT_TENANT_ID] });
  });

  it('stamps it for an agent (AgentAuthGuard): the product a platform admin creates is recorded in it', async () => {
    const { id } = (await w.as(w.http.post('/v1/products'), world.owner).send({ name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago' }).expect(201)).body as { id: string };
    expect(await tenantsOf('products.product-created', id)).toEqual({ outbox: [DEFAULT_TENANT_ID], audit: [DEFAULT_TENANT_ID] });
  });
});
