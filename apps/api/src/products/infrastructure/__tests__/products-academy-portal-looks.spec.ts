import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { DEFAULT_PUBLIC_PAGES } from '../../../shared/kernel/public-page-options.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import { DEFAULT_WIDGET_APPEARANCE, WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import { ProductNotFoundError } from '../../domain/product.errors.js';
import { WidgetLogoUrls } from '../http/widget-logo-urls.js';
import { ProductsAcademyPortalLooks } from '../products-academy-portal-looks.js';

const GROUP = '00000000-0000-7000-8000-0000000000ba';
const PORTAL = 'https://academia.example.com';

/** ADR-0176 §3: the look of a portal is that of the public pages of its owner. */
describe('the look of a portal of the academy', () => {
  const looks = (execute: ConstructorParameters<typeof ProductsAcademyPortalLooks>[0]['execute'], logger = new FakeAppLogger()) => new ProductsAcademyPortalLooks({ execute }, new WidgetLogoUrls('https://desk.example.com'), logger);

  it('is that of the public pages, with the logos at the address of the portal', async () => {
    const asked: unknown[] = [];
    const publicPages = { ...DEFAULT_PUBLIC_PAGES, radius: 4, logo: { light: WidgetLogoRef('sun'), dark: null } };
    const found = looks((query) => (asked.push(query), Promise.resolve(Ok({ ownerId: GROUP, name: 'Portal', resolved: DEFAULT_WIDGET_APPEARANCE, publicPages }))));
    const look = await found.lookOf({ groupId: GROUP }, PORTAL);
    expect(look).toMatchObject({ radius: 4, logo: { light: `${PORTAL}/v1/widget/logos/${GROUP}/sun`, dark: null }, timeZone: DEFAULT_PUBLIC_PAGE_APPEARANCE.timeZone });
    expect(asked).toEqual([{ productKey: undefined, groupKey: GROUP }]);
    expect((await found.lookOf({ groupId: GROUP })).logo.light).toBe(`https://desk.example.com/v1/widget/logos/${GROUP}/sun`); // before it is on
  });

  it('is the default when it cannot be read: the customer came for the academy', async () => {
    const logger = new FakeAppLogger();
    expect(await looks(() => Promise.resolve(Err(new ProductNotFoundError(GROUP)))).lookOf({ productId: GROUP }, PORTAL)).toBe(DEFAULT_PUBLIC_PAGE_APPEARANCE);
    expect(await looks(() => Promise.reject(new TypeError('mongodb://user:secret@host')), logger).lookOf({ productId: GROUP }, PORTAL)).toBe(DEFAULT_PUBLIC_PAGE_APPEARANCE);
    expect(JSON.stringify(logger)).toContain('academy_portal_look_unavailable');
    expect(JSON.stringify(logger)).not.toContain('secret');
  });
});
