import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { AcademyPortalDomainTakenError } from '../../../domain/academy-portal.errors.js';
import { ACADEMY_PORTAL_CHANGED } from '../../../domain/academy-portal.js';
import type { AcademyPortal, AcademyPortalChanges, AcademyPortalOwner } from '../../../domain/academy-portal.js';
import type { AcademyPortalRepository } from '../../../domain/academy-portal.repository.js';

export interface AcademyPortalWorld {
  readonly portals: AcademyPortalRepository;
  reset(): Promise<void>;
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const PRODUCT: AcademyPortalOwner = { productId: '00000000-0000-7000-8000-0000000000aa' };
const GROUP: AcademyPortalOwner = { groupId: '00000000-0000-7000-8000-0000000000ba' };
const ANA = '00000000-0000-7000-8000-0000000000e1';
const NOW = new Date('2026-12-28T12:00:00.000Z');
const [ONE, TWO] = ['academia.example.com', 'academy.example.org'];
const COMPLETE = { domain: ONE, accountName: 'iBuilder', signInUrl: 'https://app.example.com/entrar', on: true } as const;

/** The suite the in-memory and the Mongo portals of the academy must pass (ADR-0176 §1, §2). */
export function academyPortalContract(make: () => Promise<AcademyPortalWorld>): void {
  let world: AcademyPortalWorld;
  const ids = new FakeIdGenerator();
  const ctx = () => contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(NOW), ids).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], teamIds: [] } }));
  const changed = async (owner: AcademyPortalOwner, changes: AcademyPortalChanges): Promise<AcademyPortal> => {
    const portal = await world.portals.of(owner);
    expectOk(portal.change(changes, ctx(), { domains: [ONE, TWO], identified: true }));
    return portal;
  };
  const kept = async (owner: AcademyPortalOwner, changes: AcademyPortalChanges): Promise<void> => {
    expectOk(await world.portals.save(await changed(owner, changes)));
  };
  const at = async (domain: string): Promise<AcademyPortalOwner | undefined> => {
    const found = await world.portals.atDomain(domain);
    return found.isSome() ? found.unwrap().owner : undefined;
  };
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('keeps all that was decided, with its event, and nothing for the others', async () => {
    const decided = {
      ...COMPLETE,
      name: 'Academia Norte',
      language: 'browser',
      welcome: { title: { es: 'Aprende', en: 'Learn' }, text: { es: 'Una\ndos', en: '' } },
      links: [{ label: { es: 'Inicio', en: '' }, url: 'https://example.com/' }],
      headerColor: '#1e3a8a',
    } as const;
    await kept(GROUP, decided);
    expect((await world.portals.of(GROUP)).toSnapshot()).toEqual({ owner: GROUP, version: 1, ...decided, onSince: NOW, updatedAt: NOW, updatedBy: ANA });
    expect((await world.portals.of(PRODUCT)).toSnapshot()).toMatchObject({ owner: PRODUCT, version: 0, on: false, onSince: null });
    expect(await inTenant(OTHER_TENANT_ID, async () => (await world.portals.of(GROUP)).version)).toBe(0);
    expect(await world.events()).toEqual([{ type: ACADEMY_PORTAL_CHANGED, payload: { ...GROUP, keys: ['on', 'name', 'domain', 'accountName', 'signInUrl', 'language', 'welcome', 'links', 'headerColor'], on: true } }]);
  });

  it('forgets the colour of the header that was taken away (ADR-0183)', async () => {
    await kept(PRODUCT, { headerColor: '#1e3a8a' });
    await kept(PRODUCT, { headerColor: null });
    expect((await world.portals.of(PRODUCT)).values.headerColor).toBeNull();
  });

  it('finds an owner by any spelling of its id, and nothing for what is no id', async () => {
    await kept(PRODUCT, COMPLETE);
    expect((await world.portals.of({ productId: String(PRODUCT.productId).toUpperCase() })).toSnapshot()).toMatchObject({ owner: PRODUCT, version: 1, name: null, links: [] });
    expect((await world.portals.of({ groupId: 'nada' })).version).toBe(0);
  });

  it('finds the one that is on in a domain, and says which domains are taken', async () => {
    await kept(PRODUCT, COMPLETE);
    await kept(GROUP, { ...COMPLETE, domain: TWO });
    expect([await at(ONE), await at(TWO), await at('otra.example.com')]).toEqual([PRODUCT, GROUP, undefined]);
    expect(await world.portals.takenDomains()).toEqual(new Map([[ONE, PRODUCT.productId], [TWO, GROUP.groupId]]));
    expect(await inTenant(OTHER_TENANT_ID, async () => [await at(ONE), await world.portals.takenDomains()])).toEqual([undefined, new Map()]);
    await kept(PRODUCT, { on: false });
    expect([await at(ONE), await world.portals.takenDomains()]).toEqual([undefined, new Map([[TWO, GROUP.groupId]])]);
  });

  it('lets one portal be on in each domain, and those that are off wait there', async () => {
    await kept(PRODUCT, COMPLETE);
    await kept(GROUP, { ...COMPLETE, on: false });
    const second = await changed(GROUP, { on: true });
    expectErr(await world.portals.save(second), AcademyPortalDomainTakenError);
    expect([await at(ONE), (await world.portals.of(GROUP)).values.on, (await world.events()).length]).toEqual([PRODUCT, false, 2]);
    await kept(PRODUCT, { on: false });
    expectOk(await world.portals.save(second)); // the same one, now that it is free
    expect(await at(ONE)).toEqual(GROUP);
    expectErr(await world.portals.save(await changed(PRODUCT, { on: true })), AcademyPortalDomainTakenError);
  });

  it('refuses one that nobody had kept in a domain that is taken', async () => {
    await kept(PRODUCT, COMPLETE);
    expectErr(await world.portals.save(await changed(GROUP, COMPLETE)), AcademyPortalDomainTakenError);
    expect((await world.portals.of(GROUP)).version).toBe(0);
  });

  it('refuses a stale write, also when both were the first', async () => {
    for (const changes of [[{ language: 'en' }, { language: 'browser' }], [{ accountName: 'Uno' }, { accountName: 'Dos' }]] as const) {
      const [first, second] = [await changed(PRODUCT, changes[0]), await changed(PRODUCT, changes[1])];
      expectOk(await world.portals.save(first));
      expectErr(await world.portals.save(second), ConcurrencyError);
    }
    expect((await world.portals.of(PRODUCT)).values).toMatchObject({ language: 'en', accountName: 'Uno' });
    expect(await world.events()).toHaveLength(2);
  });

  it('forgets one with its owner, and leaves the others', async () => {
    await kept(PRODUCT, COMPLETE);
    await kept(GROUP, { ...COMPLETE, domain: TWO });
    await inTenant(OTHER_TENANT_ID, () => world.portals.forget(GROUP));
    expect(await at(TWO)).toEqual(GROUP);
    for (let time = 0; time < 2; time += 1) await world.portals.forget(GROUP);
    await world.portals.forget({ groupId: 'nada' });
    expect([(await world.portals.of(GROUP)).version, await at(TWO), await at(ONE)]).toEqual([0, undefined, PRODUCT]);
  });
}
