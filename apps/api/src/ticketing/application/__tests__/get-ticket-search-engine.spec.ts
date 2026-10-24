import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSearchIndexCatalog } from '../../../../test/fakes/fake-search-index-catalog.js';
import { InMemoryTicketSearchSettings } from '../../../../test/in-memory/in-memory-ticket-search-settings.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { GetTicketSearchEngine } from '../get-ticket-search-engine.js';
import type { SearchIndexDefinition, SearchIndexStatus } from '../ports/search-index-catalog.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const INDEX: SearchIndexDefinition = { name: 'tickets_search', definition: { mappings: { dynamic: false } } };
const MESSAGES: SearchIndexDefinition = { name: 'messages_search', definition: { mappings: { dynamic: false } } };
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }] };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000c1', scopes: [] };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' };

/** ADR-0082 §2: the engine the organization searches with and whether Atlas Search can serve it, as its administrator's panel page shows them. */
describe('GetTicketSearchEngine', () => {
  let settings: InMemoryTicketSearchSettings;
  let catalog: FakeSearchIndexCatalog;
  let get: GetTicketSearchEngine;

  beforeEach(() => {
    settings = new InMemoryTicketSearchSettings();
    catalog = new FakeSearchIndexCatalog();
    get = new GetTicketSearchEngine(settings, catalog, [INDEX, MESSAGES]);
  });

  it('is the text indexes while the organization never chose, with Atlas Search available and its index missing', async () => {
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ engine: 'text', atlas: { available: true, status: 'missing' } });
  });

  it('is the engine the organization chose, with the status of its indexes', async () => {
    await settings.chooseEngine('atlas', new Date('2026-10-23T10:00:00.000Z'), '00000000-0000-7000-8000-00000000ad01');
    catalog.statuses.set(INDEX.name, 'ready');
    catalog.statuses.set(MESSAGES.name, 'ready');

    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ engine: 'atlas', atlas: { available: true, status: 'ready' } });
  });

  // ADR-0082 §6 phase B: Atlas serves the search only when both indexes are ready, so the panel shows the one that stands worst.
  it.each([
    ['ready', 'building', 'building'],
    ['building', 'ready', 'building'],
    ['ready', 'missing', 'missing'],
    ['building', 'missing', 'missing'],
    ['missing', 'failed', 'failed'],
    ['failed', 'ready', 'failed'],
    // ADR-0082 phase C: an outdated index exists and only waits for the declared definition, so it stands better than one being built and worse than one up to date.
    ['outdated', 'ready', 'outdated'],
    ['ready', 'outdated', 'outdated'],
    ['outdated', 'building', 'building'],
    ['missing', 'outdated', 'missing'],
    ['outdated', 'failed', 'failed'],
  ] as const)('shows tickets %s and messages %s as %s', async (tickets: SearchIndexStatus, messages: SearchIndexStatus, shown: SearchIndexStatus) => {
    catalog.statuses.set(INDEX.name, tickets);
    catalog.statuses.set(MESSAGES.name, messages);

    expect(expectOk(await get.execute({ actor: admin })).atlas).toEqual({ available: true, status: shown });
  });

  it('asks the catalog where each index stands against its declared definition', async () => {
    const status = vi.spyOn(catalog, 'status');

    await get.execute({ actor: admin });

    expect(status.mock.calls).toEqual([[INDEX], [MESSAGES]]);
  });

  it('says Atlas Search is not available on a store without it (MongoDB Community), its index missing', async () => {
    catalog.isAvailable = false;

    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ engine: 'text', atlas: { available: false, status: 'missing' } });
  });

  it.each([
    ['a product administrator', productAdmin],
    ['an agent', agent],
    ['a product API key', service],
    ['the system (only an agent reads it, T4 review)', system],
  ])('is refused to %s: only the organization administrator reads it', async (_, actor) => {
    expectErr(await get.execute({ actor }), InsufficientRoleError);
  });
});
