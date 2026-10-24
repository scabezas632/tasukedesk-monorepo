import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeMetrics } from '../../../../test/fakes/fake-metrics.js';
import { FakeSearchIndexCatalog } from '../../../../test/fakes/fake-search-index-catalog.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryTicketSearchSettings } from '../../../../test/in-memory/in-memory-ticket-search-settings.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { SearchEngineUnavailableError } from '../../domain/ticketing.errors.js';
import { ChooseTicketSearchEngine, SEARCH_ENGINE_CHOSEN, TICKET_SEARCH_ENGINE_VIEW_FAILURES } from '../choose-ticket-search-engine.js';
import type { SearchIndexDefinition } from '../ports/search-index-catalog.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const INDEX: SearchIndexDefinition = { name: 'tickets_search', definition: { mappings: { dynamic: false } } };
const MESSAGES: SearchIndexDefinition = { name: 'messages_search', definition: { mappings: { dynamic: false } } };
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad01';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }] };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000c1', scopes: [] };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' };

/**
 * ADR-0082 §2: the organization administrator chooses the engine its agents search with. Atlas Search only where the store has it; choosing it creates or
 * updates the tickets index there; the change is recorded with the engines only, in one unit of work.
 */
describe('ChooseTicketSearchEngine', () => {
  let clock: FakeClock;
  let settings: InMemoryTicketSearchSettings;
  let catalog: FakeSearchIndexCatalog;
  let events: InMemoryEventRecorder;
  let logger: FakeAppLogger;
  let metrics: FakeMetrics;
  let choose: ChooseTicketSearchEngine;

  beforeEach(() => {
    clock = new FakeClock();
    settings = new InMemoryTicketSearchSettings();
    catalog = new FakeSearchIndexCatalog();
    events = new InMemoryEventRecorder();
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    choose = new ChooseTicketSearchEngine(settings, catalog, [INDEX, MESSAGES], events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()), logger, metrics);
  });

  it('chooses Atlas Search: ensures the tickets and the messages indexes, keeps the choice and records it, engines only', async () => {
    const view = expectOk(await choose.execute({ actor: admin, engine: 'atlas' }));

    expect(view).toEqual({ engine: 'atlas', atlas: { available: true, status: 'building' } });
    expect(catalog.ensured).toEqual([INDEX, MESSAGES]);
    expect(settings.setting).toEqual({ engine: 'atlas', updatedAt: clock.now(), updatedBy: ADMIN_ID });
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: SEARCH_ENGINE_CHOSEN, aggregateType: 'TicketSearchSettings', aggregateId: TEST_TENANT_ID, productId: null, payload: { from: 'text', to: 'atlas' } });
    expect(events.events[0]?.actor).toMatchObject({ type: 'AGENT', id: ADMIN_ID });
  });

  it('goes back to the text indexes at once, and never touches the Atlas index', async () => {
    expectOk(await choose.execute({ actor: admin, engine: 'atlas' }));
    catalog.statuses.set(INDEX.name, 'ready');
    catalog.statuses.set(MESSAGES.name, 'ready');

    const view = expectOk(await choose.execute({ actor: admin, engine: 'text' }));

    expect(view).toEqual({ engine: 'text', atlas: { available: true, status: 'ready' } });
    expect(catalog.ensured).toHaveLength(2);
    expect(settings.setting?.engine).toBe('text');
    expect(events.events.map((event) => event.payload)).toEqual([{ from: 'text', to: 'atlas' }, { from: 'atlas', to: 'text' }]);
  });

  it('refuses Atlas Search on a store without it, and writes nothing', async () => {
    catalog.isAvailable = false;

    expectErr(await choose.execute({ actor: admin, engine: 'atlas' }), SearchEngineUnavailableError);
    expect(catalog.ensured).toHaveLength(0);
    expect(settings.setting).toBeUndefined();
    expect(events.events).toHaveLength(0);
  });

  it('takes the text indexes on a store without Atlas Search', async () => {
    catalog.isAvailable = false;
    await settings.chooseEngine('atlas', clock.now(), ADMIN_ID); // chosen on a store that had it

    expect(expectOk(await choose.execute({ actor: admin, engine: 'text' }))).toEqual({ engine: 'text', atlas: { available: false, status: 'missing' } });
    expect(events.events).toHaveLength(1);
  });

  it('records nothing when the engine does not change (no choice is already the text indexes)', async () => {
    expect(expectOk(await choose.execute({ actor: admin, engine: 'text' }))).toEqual({ engine: 'text', atlas: { available: true, status: 'missing' } });
    expect(settings.setting).toBeUndefined();
    expect(events.events).toHaveLength(0);

    expectOk(await choose.execute({ actor: admin, engine: 'atlas' }));
    expectOk(await choose.execute({ actor: admin, engine: 'atlas' }));
    expect(events.events).toHaveLength(1);
  });

  it('ensures both indexes again when Atlas Search is chosen again, so a failed or deleted index is repaired', async () => {
    expectOk(await choose.execute({ actor: admin, engine: 'atlas' }));
    catalog.statuses.set(INDEX.name, 'ready');
    catalog.statuses.set(MESSAGES.name, 'failed');

    const view = expectOk(await choose.execute({ actor: admin, engine: 'atlas' }));

    expect(catalog.ensured).toEqual([INDEX, MESSAGES, INDEX, MESSAGES]);
    expect(view.atlas.status).toBe('failed'); // the fake keeps the status; Atlas rebuilds the index after `ensure`
  });

  // ADR-0082 §6 phase B: an organization already on Atlas before the messages index existed sees it `missing`, and choosing Atlas again creates it.
  it('creates the messages index for an organization whose tickets index is already ready', async () => {
    catalog.statuses.set(INDEX.name, 'ready');
    await settings.chooseEngine('atlas', clock.now(), ADMIN_ID);
    const get = await choose.execute({ actor: admin, engine: 'text' });
    expect(expectOk(get).atlas.status).toBe('missing');

    expect(expectOk(await choose.execute({ actor: admin, engine: 'atlas' })).atlas.status).toBe('building');
    expect(catalog.ensured).toEqual([INDEX, MESSAGES]);
  });

  // T4 review: the choice is kept before the answer is built; a store that cannot say where the index stands right after must not turn a saved change into a failure.
  describe('when the catalog cannot be read after the choice is kept', () => {
    const down = (): Promise<never> => Promise.reject(new Error('connection reset'));

    it('answers the kept Atlas choice with the status unknown', async () => {
      catalog.status = down;

      expect(expectOk(await choose.execute({ actor: admin, engine: 'atlas' }))).toEqual({ engine: 'atlas', atlas: { available: true, status: 'unknown' } });
      expect(settings.setting?.engine).toBe('atlas');
      expect(events.events).toHaveLength(1);
    });

    // T6/T7 review (R3-viewafter-silent-catch): never `false`, which the panel takes as «this store has no Atlas Search» and disables the option.
    it('answers the kept text choice with Atlas unknown: its availability (null) and where its index stands', async () => {
      await settings.chooseEngine('atlas', clock.now(), ADMIN_ID);
      catalog.available = down;

      expect(expectOk(await choose.execute({ actor: admin, engine: 'text' }))).toEqual({ engine: 'text', atlas: { available: null, status: 'unknown' } });
      expect(settings.setting?.engine).toBe('text');
      expect(events.events).toHaveLength(1);
    });

    // T6/T7 review (R3-viewafter-silent-catch): the failure is not swallowed silently; it is logged and counted with the engine and the class of the error only.
    it('logs and counts the failed read with the engine and the class of the error, never its message', async () => {
      class CatalogDownError extends Error {}
      catalog.status = () => Promise.reject(new CatalogDownError('connection reset by 10.0.0.7 for tickets_search'));

      expectOk(await choose.execute({ actor: admin, engine: 'atlas' }));

      expect(logger.warnings).toEqual([{ event: 'ticket_search_engine_view_failed', fields: { engine: 'atlas', errorName: 'CatalogDownError' } }]);
      expect(JSON.stringify(logger.warnings)).not.toContain('connection reset');
      expect(metrics.count(TICKET_SEARCH_ENGINE_VIEW_FAILURES, { engine: 'atlas' })).toBe(1);
    });

    it('logs and counts nothing when the catalog answers', async () => {
      expectOk(await choose.execute({ actor: admin, engine: 'text' }));

      expect(logger.warnings).toEqual([]);
      expect(metrics.count(TICKET_SEARCH_ENGINE_VIEW_FAILURES, { engine: 'text' })).toBe(0);
    });
  });

  it.each([
    ['a product administrator (golden rule 9: the organization decides it)', productAdmin],
    ['an agent', agent],
    ['a product API key', service],
    ['the system', system],
  ])('is refused to %s, and writes nothing', async (_, actor) => {
    expectErr(await choose.execute({ actor, engine: 'atlas' }), InsufficientRoleError);
    expect(catalog.ensured).toHaveLength(0);
    expect(settings.setting).toBeUndefined();
    expect(events.events).toHaveLength(0);
  });
});
