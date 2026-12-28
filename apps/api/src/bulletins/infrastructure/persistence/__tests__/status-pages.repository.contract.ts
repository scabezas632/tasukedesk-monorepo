import { expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { StatusPagesRepository } from '../../../domain/status-pages.repository.js';
import { StatusPages } from '../../../domain/status-pages.js';

export interface StatusPagesContractHarness {
  readonly pages: StatusPagesRepository;
  reset(): Promise<void>;
  events(): Promise<Array<{ type: string; payload: Record<string, unknown> }>>;
}

const IBUILDER = { groupId: '019a0000-0000-7000-8000-0000000000a1', name: 'iBuilder' };
const GENERAL = { groupId: null, name: 'general' };
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (tenantId: ActorRef['tenantId'] = TEST_TENANT_ID) =>
  contexts.create({ actor: { type: 'AGENT', tenantId, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: true, memberships: [], teamIds: [] } });

const DOMAIN = 'status.example.com';

/** The general page on, alone at a domain, and that of a group that changed its address and is off, not yet saved. */
function somePages(tenantId: ActorRef['tenantId'] = TEST_TENANT_ID): StatusPages {
  const pages = StatusPages.open(tenantId);
  pages.turnOn(GENERAL, [DOMAIN], ctx(tenantId));
  pages.turnOn(IBUILDER, [DOMAIN], ctx(tenantId));
  pages.changeAddress(IBUILDER, { domain: null, slug: 'obras' }, [DOMAIN], ctx(tenantId)).unwrap();
  pages.turnOff(IBUILDER.groupId, ctx(tenantId));
  pages.configure({ timeZone: 'America/Santiago', showsUngrouped: true, history: 'BARS' }, ctx(tenantId)).unwrap();
  return pages;
}

export function statusPagesRepositoryContract(make: () => Promise<StatusPagesContractHarness>): void {
  it('answers None for an organization that never turned one on', async () => {
    const h = await make();
    await h.reset();
    expect((await h.pages.findByTenant(TEST_TENANT_ID)).isNone()).toBe(true);
  });

  it('keeps the pages with their events, and reads them back one version on', async () => {
    const h = await make();
    await h.reset();
    const pages = somePages();
    expect((await h.pages.save(pages)).isOk()).toBe(true);
    expect((await h.pages.findByTenant(TEST_TENANT_ID)).unwrap().toSnapshot()).toEqual({ ...pages.toSnapshot(), version: 1 });
    expect((await h.events()).map((event) => event.type)).toEqual([
      'bulletins.status-page-turned-on', 'bulletins.status-page-turned-on', 'bulletins.status-page-address-changed', 'bulletins.status-page-turned-off', 'bulletins.status-pages-configured',
    ]);
  });

  it('keeps those that have no zone yet', async () => {
    const h = await make();
    await h.reset();
    const pages = StatusPages.open(TEST_TENANT_ID);
    pages.turnOn(GENERAL, [], ctx());
    await h.pages.save(pages);
    expect((await h.pages.findByTenant(TEST_TENANT_ID)).unwrap().toSnapshot().timeZone).toBeNull();
  });

  it('refuses a stale write and a second creation, writing no event', async () => {
    const h = await make();
    await h.reset();
    await h.pages.save(somePages());
    const written = (await h.events()).length;
    expect((await h.pages.save(somePages())).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    const [first, second] = [(await h.pages.findByTenant(TEST_TENANT_ID)).unwrap(), (await h.pages.findByTenant(TEST_TENANT_ID)).unwrap()];
    for (const pages of [first, second]) pages.turnOff(null, ctx());
    expect((await h.pages.save(first)).isOk()).toBe(true);
    expect((await h.pages.save(second)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect(await h.events()).toHaveLength(written + 1);
  });

  it('keeps those of each organization out of the other’s sight', async () => {
    const h = await make();
    await h.reset();
    await h.pages.save(somePages());
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await h.pages.findByTenant(TEST_TENANT_ID)).isNone()).toBe(true);
      expect((await h.pages.save(somePages(OTHER_TENANT_ID))).isOk()).toBe(true);
    });
    expect((await h.pages.findByTenant(TEST_TENANT_ID)).unwrap().version).toBe(1);
  });
}
