import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAcademyPortalRepository } from '../../../../test/fakes/in-memory-academy-portal.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { Some } from '../../../shared/kernel/result.js';
import { AcademyPortal } from '../../domain/academy-portal.js';
import type { AcademyPortalOwner, AcademyPortalValues } from '../../domain/academy-portal.js';
import { KnowledgeSettings } from '../../domain/knowledge-settings.js';
import { ShowAcademyPortal } from '../show-academy-portal.js';

const [PRODUCT, GROUP] = ['aa', 'ba'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string];
const DOMAIN = 'academia.example.com';
const VALUES: AcademyPortalValues = {
  on: true, name: null, domain: DOMAIN, accountName: 'iBuilder', signInUrl: 'https://app.example.com/entrar', language: 'es',
  welcome: { title: { es: 'Bienvenido', en: 'Welcome' }, text: { es: 'Aprende a usar iBuilder', en: '' } },
  links: [{ label: { es: 'Ayuda', en: 'Help' }, url: 'https://www.example.com/ayuda' }, { label: { es: '', en: 'Contact' }, url: 'https://www.example.com/contacto' }],
};

/** ADR-0176 §3: what anybody sees at the domain of a portal, before entering too. */
describe('the page of a portal', () => {
  let portals: InMemoryAcademyPortalRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let active: boolean;
  let asked: unknown[];
  let show: ShowAcademyPortal;
  beforeEach(() => {
    portals = new InMemoryAcademyPortalRepository();
    settings = new InMemoryKnowledgeSettingsRepository();
    active = true;
    asked = [];
    show = new ShowAcademyPortal({
      portals,
      settings,
      owners: { find: ({ productId }) => Promise.resolve(Some({ name: productId === undefined ? 'Portal' : 'iBuilder Obras', identified: true, active })) },
      looks: { lookOf: (...asking) => (asked.push(asking), Promise.resolve(DEFAULT_PUBLIC_PAGE_APPEARANCE)) },
      domains: [{ name: DOMAIN, url: `https://${DOMAIN}` }],
    });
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
      appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE,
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
});
