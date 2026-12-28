import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAcademyPortalRepository } from '../../../../test/fakes/in-memory-academy-portal.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { AcademyPortalOwner } from '../../domain/academy-portal.js';
import { AcademyPages } from '../academy-pages.js';

const [PRODUCT, FIRST, SECOND] = ['aa', 'ba', 'bb'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string, string];
const [OWN, OF_GROUP, OTHER] = ['academia.example.com', 'grupo.example.com', 'otra.example.com'];
const SAVED = 'https://app.example.com/academia';

/** ADR-0170 §8, ADR-0176 §1: where the customers of a product read its academy, which is what a link in a reply opens. */
describe('the page of the academy of a product', () => {
  let portals: InMemoryAcademyPortalRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let groups: readonly string[];
  let pages: AcademyPages;
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-28T12:00:00.000Z')), new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  beforeEach(() => {
    portals = new InMemoryAcademyPortalRepository();
    settings = new InMemoryKnowledgeSettingsRepository();
    groups = [];
    pages = new AcademyPages({ settings, portals, owners: { groupsWith: () => Promise.resolve(groups) }, domains: [OWN, OF_GROUP, OTHER].map((name) => ({ name, url: `https://${name}` })) });
  });
  const save = async (academyUrl: string) => {
    const own = await settings.of(PRODUCT);
    expectOk(own.change({ academyUrl }, ctx()));
    expectOk(await settings.save(own));
  };
  const turn = async (owner: AcademyPortalOwner, on: boolean, domain: string) => {
    const portal = await portals.of(owner);
    expectOk(portal.change({ on, domain, accountName: 'iBuilder', signInUrl: 'https://app.example.com/entrar' }, ctx(), { domains: [OWN, OF_GROUP, OTHER, 'vieja.example.com'], identified: true }));
    expectOk(await portals.save(portal));
  };

  it('is the one the product saved, also with a portal on', async () => {
    await turn({ productId: PRODUCT }, true, OWN);
    await save(SAVED);
    expect(await pages.of(PRODUCT)).toBe(SAVED);
    expect(await pages.portalOf(PRODUCT)).toEqual({ url: `https://${OWN}`, ofGroup: false });
  });

  it('is its portal while it is on, and without one that of a group with the product', async () => {
    groups = [FIRST, SECOND];
    expect(await pages.of(PRODUCT)).toBeNull();
    await turn({ groupId: SECOND }, true, OF_GROUP);
    expect(await pages.of(PRODUCT)).toBe(`https://${OF_GROUP}`);
    expect(await pages.portalOf(PRODUCT)).toEqual({ url: `https://${OF_GROUP}`, ofGroup: true });
    await turn({ groupId: FIRST }, true, OTHER);
    expect(await pages.of(PRODUCT)).toBe(`https://${OTHER}`); // the order of the groups
    await turn({ productId: PRODUCT }, true, OWN);
    expect(await pages.of(PRODUCT)).toBe(`https://${OWN}`);
    await turn({ productId: PRODUCT }, false, OWN);
    expect(await pages.of(PRODUCT)).toBe(`https://${OTHER}`);
  });

  it('is none with a portal in a domain that the installation no longer has, nor with that of a group without the product', async () => {
    await turn({ productId: PRODUCT }, true, 'vieja.example.com');
    await turn({ groupId: FIRST }, true, OF_GROUP);
    expect(await pages.of(PRODUCT)).toBeNull();
  });
});
