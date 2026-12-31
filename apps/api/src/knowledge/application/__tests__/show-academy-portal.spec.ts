import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAcademyPortalRepository } from '../../../../test/fakes/in-memory-academy-portal.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { parseHexColor } from '../../../shared/kernel/color-contrast.js';
import { ProductAdministrationNotAllowedError } from '../../../shared/kernel/product-access.errors.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { Some } from '../../../shared/kernel/result.js';
import { withHeader } from '../../../shared/kernel/widget-appearance.js';
import type { SuggestableArticle } from '../../domain/article.repository.js';
import type { PublishedCourse } from '../../domain/course.repository.js';
import { InvalidAcademyPortalError } from '../../domain/academy-portal.errors.js';
import { AcademyPortal } from '../../domain/academy-portal.js';
import type { AcademyPortalChanges, AcademyPortalOwner, AcademyPortalValues } from '../../domain/academy-portal.js';
import { KnowledgeSettings } from '../../domain/knowledge-settings.js';
import { AcademyPortalPolicy } from '../academy-portal.policy.js';
import { PreviewAcademyPortal, ShowAcademyPortal } from '../show-academy-portal.js';

const [PRODUCT, GROUP] = ['aa', 'ba'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string];
const DOMAIN = 'academia.example.com';
const VALUES: AcademyPortalValues = {
  on: true, name: null, domain: DOMAIN, accountName: 'iBuilder', signInUrl: 'https://app.example.com/entrar', language: 'es',
  welcome: { title: { es: 'Bienvenido', en: 'Welcome' }, text: { es: 'Aprende a usar iBuilder', en: '' } },
  links: [{ label: { es: 'Ayuda', en: 'Help' }, url: 'https://www.example.com/ayuda' }, { label: { es: '', en: 'Contact' }, url: 'https://www.example.com/contacto' }],
  headerColor: null,
};

/** ADR-0176 §3: what anybody sees at the domain of a portal, before entering too. */
describe('the page of a portal', () => {
  let portals: InMemoryAcademyPortalRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let active: boolean;
  let asked: unknown[];
  let products: readonly string[];
  let courses: Array<Pick<PublishedCourse, 'productId' | 'articleIds' | 'certificate'>>;
  let articles: Array<{ productId: string } & Pick<SuggestableArticle, 'id'> & { video: object | null }>;
  let read: number;
  let show: ShowAcademyPortal;
  let preview: PreviewAcademyPortal;
  beforeEach(() => {
    portals = new InMemoryAcademyPortalRepository();
    settings = new InMemoryKnowledgeSettingsRepository();
    active = true;
    [asked, products, courses, articles, read] = [[], [PRODUCT], [], [], 0];
    const deps = {
      portals,
      settings,
      owners: {
        find: ({ productId }: AcademyPortalOwner) => Promise.resolve(Some({ name: productId === undefined ? 'Portal' : 'iBuilder Obras', identified: true, active })),
        groupsWith: () => Promise.resolve([]),
        productsOf: () => Promise.resolve(products),
      },
      looks: { lookOf: (...asking: unknown[]) => (asked.push(asking), Promise.resolve(DEFAULT_PUBLIC_PAGE_APPEARANCE)) },
      courses: { listPublished: (ids: readonly string[]) => (read++, Promise.resolve(courses.filter(({ productId }) => ids.includes(productId)) as unknown as readonly PublishedCourse[])) },
      articles: { listPublished: (id: string) => Promise.resolve(articles.filter(({ productId }) => productId === id) as unknown as readonly SuggestableArticle[]) },
      domains: [{ name: DOMAIN, url: `https://${DOMAIN}` }],
    };
    show = new ShowAcademyPortal(deps);
    preview = new PreviewAcademyPortal({ ...deps, policy: new AcademyPortalPolicy() });
  });
  const keep = async (values: Partial<AcademyPortalValues> = {}, owner: AcademyPortalOwner = { productId: PRODUCT }) =>
    expectOk(await portals.save(AcademyPortal.fromSnapshot({ ...VALUES, ...values, owner, version: 0, onSince: new Date('2026-12-28T12:00:00.000Z') } as Parameters<typeof AcademyPortal.fromSnapshot>[0])));
  const page = async (acceptLanguage?: string) => (await show.execute({ domain: DOMAIN, acceptLanguage })).unwrap();

  it('is what the administrator wrote, with the look of its owner at the address of the portal', async () => {
    await keep();
    expect(await page()).toEqual({
      owner: { productId: PRODUCT }, url: `https://${DOMAIN}`, locale: 'es', title: 'iBuilder Obras', accountName: 'iBuilder',
      welcome: { title: 'Bienvenido', text: 'Aprende a usar iBuilder' },
      links: [{ label: 'Ayuda', url: 'https://www.example.com/ayuda' }, { label: 'Contact', url: 'https://www.example.com/contacto' }],
      appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, ownHeader: false, inside: { courses: false, videos: false, certificates: false },
    });
    expect(asked).toEqual([[{ productId: PRODUCT }, `https://${DOMAIN}`]]);
  });

  it('is headed by the name of the academy of the product, or by that of the portal of a group', async () => {
    expectOk(await settings.save(KnowledgeSettings.fromSnapshot({ ...KnowledgeSettings.initial(PRODUCT).toSnapshot(), academyName: 'Academia iBuilder' })));
    await keep();
    expect((await page()).title).toBe('Academia iBuilder');
    await portals.forget({ productId: PRODUCT });
    await keep({ name: 'Aprende' }, { groupId: GROUP });
    expect(await page()).toMatchObject({ owner: { groupId: GROUP }, title: 'Aprende' });
  });

  it.each([
    ['es', 'en-US,en;q=0.9', 'es', ['Bienvenido', 'Aprende a usar iBuilder']],
    ['en', 'es', 'en', ['Welcome', 'Aprende a usar iBuilder']], // what is not written in English is shown in Spanish
    ['browser', 'en-US,en;q=0.9', 'en', ['Welcome', 'Aprende a usar iBuilder']],
    ['browser', 'fr', 'es', ['Bienvenido', 'Aprende a usar iBuilder']],
    ['browser', undefined, 'es', ['Bienvenido', 'Aprende a usar iBuilder']],
  ] as const)('chosen as «%s», for a browser in «%s» is in «%s»', async (language, acceptLanguage, locale, welcome) => {
    await keep({ language });
    const shown = await page(acceptLanguage);
    expect([shown.locale, [shown.welcome.title, shown.welcome.text]]).toEqual([locale, welcome]);
  });

  it('has a header of its own colour when it was given one, in both themes, and the rest as its owner has it (ADR-0183)', async () => {
    const header = parseHexColor('#1e3a8a').unwrap();
    await keep({ headerColor: header });
    const { light, dark } = DEFAULT_PUBLIC_PAGE_APPEARANCE.colors;
    const own = { ...DEFAULT_PUBLIC_PAGE_APPEARANCE, colors: { light: withHeader(light, header), dark: withHeader(dark, header) } };
    const { appearance, ownHeader } = await page();
    expect([appearance, ownHeader]).toEqual([own, true]);
  });

  describe('says what is inside (ADR-0186), and only what is true of what is published now', () => {
    const inside = async () => (await page()).inside;
    const named = async (productId: string) => expectOk(await settings.save(KnowledgeSettings.fromSnapshot({ ...KnowledgeSettings.initial(productId).toSnapshot(), academyName: 'Academia' })));
    const [READ, SEEN, GONE] = ['f1', 'f2', 'f3'];
    beforeEach(async () => {
      await keep();
      articles = [{ productId: PRODUCT, id: READ, video: null }, { productId: PRODUCT, id: SEEN, video: {} }];
    });

    it('has courses once one of them has something to read, and videos when they have one', async () => {
      courses = [{ productId: PRODUCT, articleIds: [GONE], certificate: true }];
      await named(PRODUCT);
      expect(await inside()).toEqual({ courses: false, videos: false, certificates: false }); // nobody finds that course
      courses.push({ productId: PRODUCT, articleIds: [GONE, READ], certificate: false });
      expect(await inside()).toEqual({ courses: true, videos: false, certificates: false });
      courses.push({ productId: PRODUCT, articleIds: [SEEN], certificate: false });
      expect(await inside()).toEqual({ courses: true, videos: true, certificates: false });
    });

    it('has certificates when a course gives one, which takes an academy with a name (ADR-0170 §8)', async () => {
      courses = [{ productId: PRODUCT, articleIds: [READ], certificate: true }];
      expect((await inside()).certificates).toBe(false);
      await named(PRODUCT);
      expect((await inside()).certificates).toBe(true);
    });

    it('counts every product of a group, and none that is off', async () => {
      const other = '00000000-0000-7000-8000-0000000000ab';
      [courses, articles] = [[{ productId: other, articleIds: [SEEN], certificate: true }], [{ productId: other, id: SEEN, video: {} }]];
      await named(other);
      products = [PRODUCT, other];
      expect(await inside()).toEqual({ courses: true, videos: true, certificates: true });
      products = [PRODUCT];
      expect(await inside()).toEqual({ courses: false, videos: false, certificates: false });
    });

    it('is not looked for once the customer is in, who sees it', async () => {
      courses = [{ productId: PRODUCT, articleIds: [READ], certificate: false }];
      const shown = (await show.execute({ domain: DOMAIN, signedIn: true })).unwrap();
      expect([shown.inside.courses, read]).toEqual([false, 0]);
    });
  });

  it('is nothing in a domain without a portal on, in one that the installation no longer has, nor for a product that was turned off', async () => {
    const at = async (domain: string) => (await show.execute({ domain })).isNone();
    expect(await at(DOMAIN)).toBe(true);
    await keep();
    expect([await at(DOMAIN), await at('otra.example.com')]).toEqual([false, true]);
    active = false;
    expect(await at(DOMAIN)).toBe(true);
    await portals.forget({ productId: PRODUCT });
    await keep({ domain: 'vieja.example.com' });
    expect(await at('vieja.example.com')).toBe(true);
  });

  describe('before it is on', () => {
    const boss: Extract<ActorRef, { type: 'AGENT' }> = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: GROUP, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [], knowledgeMemberships: [] };
    const see = (changes: AcademyPortalChanges = {}, actor = boss, locale: 'es' | 'en' = 'es') => preview.execute({ actor, owner: { productId: PRODUCT }, locale, changes });

    it('is what is being written over what was kept, and keeps nothing', async () => {
      await keep({ on: false, accountName: null });
      active = false; // that of a product that is off can be prepared too
      const shown = expectOk(await see({ welcome: { title: { es: '  Aprende  ', en: '' }, text: { es: '', en: 'In English' } } }));
      expect(shown).toMatchObject({ locale: 'es', title: 'iBuilder Obras', accountName: 'iBuilder Obras', welcome: { title: 'Aprende', text: 'In English' }, links: [{ label: 'Ayuda' }, { label: 'Contact' }] });
      expect(asked).toEqual([[{ productId: PRODUCT }]]); // with the logos of the installation: nothing answers in its domain yet
      expect((await portals.of({ productId: PRODUCT })).values.welcome).toEqual(VALUES.welcome);
      expect(portals.outbox).toEqual([]);
    });

    it('is in the colour being chosen for its header, and in that of its owner once it is taken away', async () => {
      await keep({ headerColor: parseHexColor('#0f766e').unwrap() });
      const headerWith = async (changes: AcademyPortalChanges) => {
        const { appearance, ownHeader } = expectOk(await see(changes));
        return [appearance.colors.light.headerBackground, ownHeader];
      };
      expect([await headerWith({}), await headerWith({ headerColor: '#1e3a8a' }), await headerWith({ headerColor: null })]).toEqual([
        ['#0f766e', true], ['#1e3a8a', true], [DEFAULT_PUBLIC_PAGE_APPEARANCE.colors.light.headerBackground, false],
      ]);
    });

    it('says what is inside now, as a visitor will read it', async () => {
      [courses, articles] = [[{ productId: PRODUCT, articleIds: ['f2'], certificate: false }], [{ productId: PRODUCT, id: 'f2', video: {} }]];
      expect(expectOk(await see()).inside).toEqual({ courses: true, videos: true, certificates: false });
    });

    it('needs nothing kept, and is in the language asked for', async () => {
      expect(expectOk(await see({ accountName: 'iBuilder', links: [] }, boss, 'en'))).toMatchObject({ locale: 'en', accountName: 'iBuilder', welcome: { title: '', text: '' }, links: [] });
    });

    it('is for who administers it, and refuses what could not be kept', async () => {
      expectErr(await see({}, { ...boss, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }), ProductAdministrationNotAllowedError);
      expectErr(await see({ links: [{ label: { es: 'x', en: '' }, url: 'javascript:alert(1)' }] }), InvalidAcademyPortalError);
    });
  });
});
