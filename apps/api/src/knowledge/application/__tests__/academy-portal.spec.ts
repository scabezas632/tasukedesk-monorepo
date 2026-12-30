import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAcademyPortalRepository } from '../../../../test/fakes/in-memory-academy-portal.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductAdministrationNotAllowedError } from '../../../shared/kernel/product-access.errors.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE as LOOK } from '../../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../../shared/kernel/public-page-appearance.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { AcademyPortalDomainTakenError, AcademyPortalNotFoundError, AcademyPortalNotReadyError, InvalidAcademyPortalError } from '../../domain/academy-portal.errors.js';
import type { AcademyPortalChanges, AcademyPortalOwner } from '../../domain/academy-portal.js';
import { ChangeAcademyPortal, GetAcademyPortal } from '../academy-portal.js';
import { AcademyPortalPolicy } from '../academy-portal.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GROUP = '00000000-0000-7000-8000-0000000000ba';
const GHOST = '00000000-0000-7000-8000-0000000000af';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const agent = (role: ProductRole | null, tenantAdmin = false): Extract<ActorRef, { type: 'AGENT' }> => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin, memberships: role === null ? [] : [PRODUCT, GHOST].map((productId) => ({ productId, role })), teamIds: [] });
const [admin, boss] = [agent('PRODUCT_ADMIN'), agent(null, true)];
const [OF_PRODUCT, OF_GROUP]: AcademyPortalOwner[] = [{ productId: PRODUCT }, { groupId: GROUP }] as [AcademyPortalOwner, AcademyPortalOwner];

const DOMAINS = [{ name: 'academia.example.com', url: 'https://academia.example.com' }, { name: 'academy.example.org', url: 'https://academy.example.org' }];
const COMPLETE = { domain: 'academia.example.com', accountName: 'iBuilder', signInUrl: 'https://app.example.com/entrar' } as const;

/** ADR-0176 §1-§3: «Portal de la academia», decided by who administers the identity of its customers. */
describe('the portal of an academy', () => {
  let portals: InMemoryAcademyPortalRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let identified: boolean;
  let look: PublicPageAppearance;
  let change: (actor: ActorRef, owner: AcademyPortalOwner, changes: AcademyPortalChanges) => ReturnType<ChangeAcademyPortal['execute']>;
  let read: (actor: ActorRef, owner: AcademyPortalOwner) => ReturnType<GetAcademyPortal['execute']>;

  beforeEach(() => {
    portals = new InMemoryAcademyPortalRepository();
    settings = new InMemoryKnowledgeSettingsRepository();
    identified = true;
    look = LOOK;
    const looks = { lookOf: () => Promise.resolve(look) };
    const owners = {
      find: ({ productId, groupId }: AcademyPortalOwner) => Promise.resolve(productId === PRODUCT ? Some({ name: 'iBuilder Obras', identified, active: true }) : groupId === GROUP ? Some({ name: 'iBuilder', identified, active: true }) : None),
    };
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const deps = { portals, settings, owners, looks, policy: new AcademyPortalPolicy(), domains: DOMAINS, contexts };
    const [changing, reading] = [new ChangeAcademyPortal(deps), new GetAcademyPortal(deps)];
    change = (actor, owner, changes) => changing.execute({ actor, owner, changes });
    read = (actor, owner) => reading.execute({ actor, owner });
  });
  const view = async (actor: ActorRef, owner: AcademyPortalOwner) => expectOk(await read(actor, owner));

  it('says what it is, where it can be and whether its owner identifies its customers', async () => {
    expect(await view(admin, OF_PRODUCT)).toEqual({
      on: false,
      name: null,
      domain: null,
      accountName: null,
      signInUrl: null,
      language: 'es',
      welcome: { title: { es: '', en: '' }, text: { es: '', en: '' } },
      links: [],
      headerColor: null,
      inheritedHeaderColor: LOOK.colors.light.headerBackground,
      title: 'iBuilder Obras',
      url: null,
      identified: true,
      domains: DOMAINS.map((domain) => ({ ...domain, returnUrl: `${domain.url}/sign-in/return`, taken: false })),
    });
    identified = false;
    expect(await view(boss, OF_GROUP)).toMatchObject({ title: 'iBuilder', identified: false });
  });

  it('is headed with the name of the academy: of the product, or the one a group wrote here', async () => {
    const named = await settings.of(PRODUCT);
    expectOk(named.change({ academyName: 'Academia Obras' }, new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: admin })));
    expectOk(await settings.save(named));
    expectOk(await change(boss, OF_GROUP, { name: 'Academia iBuilder' }));
    expect([(await view(admin, OF_PRODUCT)).title, (await view(boss, OF_GROUP)).title]).toEqual(['Academia Obras', 'Academia iBuilder']);
  });

  it('says the colour its header has, and the one it would have without it, in the theme it is seen in (ADR-0183)', async () => {
    const { light, dark } = LOOK.colors;
    look = { ...LOOK, colors: { light: { ...light, headerBackground: '#2494ff' as typeof light.headerBackground }, dark: { ...dark, headerBackground: '#0b1f4d' as typeof dark.headerBackground } } };
    expectOk(await change(boss, OF_GROUP, { headerColor: '#1e3a8a' }));
    expect(await view(boss, OF_GROUP)).toMatchObject({ headerColor: '#1e3a8a', inheritedHeaderColor: '#2494ff' });
    look = { ...look, theme: 'auto' };
    expect((await view(boss, OF_GROUP)).inheritedHeaderColor).toBe('#2494ff');
    look = { ...look, theme: 'dark' };
    expect((await view(boss, OF_GROUP)).inheritedHeaderColor).toBe('#0b1f4d');
  });

  it('is turned on by who administers the product, at the address it says', async () => {
    expectOk(await change(admin, { productId: PRODUCT.toUpperCase() }, { ...COMPLETE, on: true }));
    expect(await view(admin, OF_PRODUCT)).toMatchObject({ ...COMPLETE, on: true, url: 'https://academia.example.com', domains: [{ taken: false }, { taken: false }] }); // its own domain is not taken by another
    expect(portals.outbox.map(({ payload }) => payload)).toEqual([{ productId: PRODUCT, keys: ['on', 'domain', 'accountName', 'signInUrl'], on: true }]);
    expectOk(await change(admin, OF_PRODUCT, COMPLETE)); // as it was: nothing is written
    expect(portals.outbox).toHaveLength(1);
  });

  it('is not turned on without an identity of its customers, nor in the domain of another', async () => {
    identified = false;
    expect(expectErr(await change(admin, OF_PRODUCT, { ...COMPLETE, on: true }), AcademyPortalNotReadyError).missing).toEqual(['identity']);
    identified = true;
    expectOk(await change(admin, OF_PRODUCT, { ...COMPLETE, on: true }));
    expect((await view(boss, OF_GROUP)).domains.map(({ taken }) => taken)).toEqual([true, false]);
    expectErr(await change(boss, OF_GROUP, { ...COMPLETE, on: true }), AcademyPortalDomainTakenError);
    expectErr(await change(boss, OF_GROUP, { domain: 'otra.example.com' }), InvalidAcademyPortalError);
    expect((await view(boss, OF_GROUP)).on).toBe(false);
  });

  it('has no address while the installation does not have its domain', async () => {
    expectOk(await change(admin, OF_PRODUCT, { ...COMPLETE, on: true }));
    const reading = new GetAcademyPortal({ portals, settings, owners: { find: () => Promise.resolve(Some({ name: 'iBuilder', identified, active: true })) }, looks: { lookOf: () => Promise.resolve(LOOK) }, policy: new AcademyPortalPolicy(), domains: [] });
    expect(expectOk(await reading.execute({ actor: admin, owner: OF_PRODUCT }))).toMatchObject({ on: true, domain: 'academia.example.com', url: null, domains: [] });
  });

  it.each<[string, ActorRef, AcademyPortalOwner]>([
    ['who administers another product', { ...agent(null), memberships: [{ productId: GHOST, role: 'PRODUCT_ADMIN' }] }, OF_PRODUCT],
    ['a supervisor', agent('SUPERVISOR'), OF_PRODUCT],
    ['an editor of Dojo', { ...agent('AGENT'), knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }] }, OF_PRODUCT],
    ['the administrator of the organization without a role in the product', boss, OF_PRODUCT],
    ['who administers a product, that of a group', admin, OF_GROUP],
    ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: true }, OF_PRODUCT],
  ])('is not for %s', async (_, actor, owner) => {
    expectErr(await read(actor, owner), ProductAdministrationNotAllowedError);
    expectErr(await change(actor, owner, { language: 'en' }), ProductAdministrationNotAllowedError);
    expect(portals.outbox).toEqual([]);
  });

  it('is of a product or of a group that exists', async () => {
    for (const [actor, owner] of [[admin, { productId: GHOST }], [boss, { groupId: GHOST }], [boss, { groupId: 'nada' }]] as const) {
      expectErr(await read(actor, owner), AcademyPortalNotFoundError);
      expectErr(await change(actor, owner, { language: 'en' }), AcademyPortalNotFoundError);
    }
  });
});
