import { expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { ServiceCatalog } from '../../../domain/service-catalog.js';
import type { ServiceCatalogRepository } from '../../../domain/service-catalog.repository.js';

export interface ServiceCatalogContractHarness {
  readonly catalogs: ServiceCatalogRepository;
  reset(): Promise<void>;
  events(): Promise<Array<{ type: string; payload: Record<string, unknown> }>>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: true, memberships: [], teamIds: [] };
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const WIDGET = { kind: 'PRODUCT', id: PRODUCT } as const;

/** A catalog with a group, a component in it and one without a group, not yet saved. */
function aCatalog(): ServiceCatalog {
  const ctx = contexts.create({ actor });
  const catalog = ServiceCatalog.open(TEST_TENANT_ID);
  const groupId = catalog.createGroup({ name: 'iBuilder', visibility: { kind: 'ALL' } }, [WIDGET], ctx).unwrap();
  catalog.createComponent({ name: 'Ingreso', description: 'Entrar', groupId }, [WIDGET], ctx).unwrap();
  catalog.createComponent({ name: 'Ingreso', groupId: null, visibility: { kind: 'SOME', widgets: [WIDGET] } }, [WIDGET], ctx).unwrap();
  return catalog;
}

export function serviceCatalogRepositoryContract(make: () => Promise<ServiceCatalogContractHarness>): void {
  it('answers None for an organization that has none', async () => {
    const h = await make();
    await h.reset();
    expect((await h.catalogs.findByTenant(TEST_TENANT_ID)).isNone()).toBe(true);
  });

  it('keeps a catalog with its events, and reads it back one version on', async () => {
    const h = await make();
    await h.reset();
    const catalog = aCatalog();
    expect((await h.catalogs.save(catalog)).isOk()).toBe(true);
    const read = (await h.catalogs.findByTenant(TEST_TENANT_ID)).unwrap();
    expect(read.toSnapshot()).toEqual({ ...catalog.toSnapshot(), version: 1 });
    expect((await h.events()).map((e) => e.type)).toEqual([
      'bulletins.component-group-created', 'bulletins.visibility-changed', 'bulletins.component-created', 'bulletins.component-created', 'bulletins.visibility-changed',
    ]);
  });

  it('reads the catalog to name its components, and leaves its version, its content and its events as they were', async () => {
    const h = await make();
    await h.reset();
    expect((await h.catalogs.findToName(TEST_TENANT_ID)).isNone()).toBe(true);
    await h.catalogs.save(aCatalog());
    const [stored, written] = [(await h.catalogs.findByTenant(TEST_TENANT_ID)).unwrap(), (await h.events()).length];
    expect((await h.catalogs.findToName(TEST_TENANT_ID)).unwrap().toSnapshot()).toEqual(stored.toSnapshot());
    stored.forgetWidget(WIDGET, contexts.create({ actor }));
    expect((await h.catalogs.save(stored)).isOk()).toBe(true);
    expect(await h.events()).toHaveLength(written + 1);
  });

  it('refuses a stale write and a second creation, writing no event', async () => {
    const h = await make();
    await h.reset();
    expect((await h.catalogs.save(aCatalog())).isOk()).toBe(true);
    const written = (await h.events()).length;
    expect((await h.catalogs.save(aCatalog())).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    const first = (await h.catalogs.findByTenant(TEST_TENANT_ID)).unwrap();
    const second = (await h.catalogs.findByTenant(TEST_TENANT_ID)).unwrap();
    first.forgetWidget(WIDGET, contexts.create({ actor }));
    second.forgetWidget(WIDGET, contexts.create({ actor }));
    expect((await h.catalogs.save(first)).isOk()).toBe(true);
    expect((await h.catalogs.save(second)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect((await h.events()).length).toBe(written + 1);
  });

  it('keeps one catalog for each organization, out of the other’s sight', async () => {
    const h = await make();
    await h.reset();
    await h.catalogs.save(aCatalog());
    await inTenant(OTHER_TENANT_ID, async () => expect((await h.catalogs.findByTenant(OTHER_TENANT_ID)).isNone()).toBe(true));
  });
}
