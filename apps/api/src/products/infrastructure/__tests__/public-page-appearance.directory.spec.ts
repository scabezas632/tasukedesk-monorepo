import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { parsePublicPageOptions } from '../../../shared/kernel/public-page-options.js';
import type { PublicPageOptions } from '../../../shared/kernel/public-page-options.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { BrandOptions, WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';
import type { ProductSla } from '../../application/ports/product-sla.reader.js';
import { GetPublicWidgetAppearance } from '../../application/public-widget-appearance.js';
import { WidgetLogoUrls } from '../http/widget-logo-urls.js';
import { ProductsPublicPageAppearanceDirectory } from '../public-page-appearance.directory.js';

const PRODUCT = '019a0000-0000-7000-8000-0000000000a1';
const URLS = new WidgetLogoUrls('https://desk.example.com/api/');
const calendar = expectOk(BusinessCalendar.create({ timeZone: 'America/Santiago', weeklySchedule: { MONDAY: [{ start: '09:00', end: '18:00' }] } }));
const SLA = { slaOf: () => Promise.resolve(Some({ calendar } as ProductSla)) };
const pages = (input: unknown): PublicPageOptions => expectOk(parsePublicPageOptions(input));

interface Level {
  readonly pages?: PublicPageOptions;
  readonly brand?: BrandOptions;
  readonly widget?: WidgetAppearanceOptions;
}

/** ADR-0163 §2, §3, §5: the public page of a product shows its own options over its brand, then the organization's; never what a widget replaced. */
describe('the look of the public pages of a product', () => {
  const directoryOf = (product: Level, organization: Level = {}, sla: ConstructorParameters<typeof ProductsPublicPageAppearanceDirectory>[2] = SLA) =>
    new ProductsPublicPageAppearanceDirectory(
      new GetPublicWidgetAppearance(
        {
          productOf: (key) =>
            Promise.resolve(key === PRODUCT ? Some({ tenantId: TEST_TENANT_ID, productId: PRODUCT, name: 'Billing', options: product.widget ?? {}, brand: product.brand ?? {}, publicPages: product.pages ?? {} }) : None),
          groupOf: () => Promise.resolve(None),
          organizationOf: () => Promise.resolve(None),
        },
        {
          organizationOptions: () => Promise.resolve(organization.widget ?? {}),
          organizationBrand: () => Promise.resolve(organization.brand ?? {}),
          organizationPublicPages: () => Promise.resolve(organization.pages ?? {}),
        },
      ),
      URLS,
      sla,
    );

  it('is its own options, then its brand, then the organization\'s, with its texts and the zone of its calendar', async () => {
    const look = await directoryOf(
      { pages: pages({ header: 'name', texts: { es: { footer: 'Escríbenos.' } } }), brand: { radius: 2 } },
      { pages: pages({ header: 'logo', theme: 'auto', radius: 9 }), brand: { radius: 24 } },
    ).appearanceOf(PRODUCT);
    expect(look).toMatchObject({ header: 'name', theme: 'auto', radius: 2, timeZone: 'America/Santiago', texts: { es: { footer: 'Escríbenos.', formTitle: 'Completa tu solicitud' } } });
  });

  it('is not changed by what the widget sets or replaces for itself, its theme included', async () => {
    const look = await directoryOf({ widget: { radius: 20, theme: 'dark' } }, { widget: { radius: 24, theme: 'auto' } }).appearanceOf(PRODUCT);
    expect(look).toEqual({ ...DEFAULT_PUBLIC_PAGE_APPEARANCE, timeZone: 'America/Santiago' });
  });

  it('names the logos by the address the widget loads them from', async () => {
    const look = await directoryOf({ pages: pages({ logo: { light: 'sun' } }) }, { brand: pages({ logo: { dark: 'moon' } }) }).appearanceOf(PRODUCT);
    expect(look.logo).toEqual({ light: `https://desk.example.com/api/v1/widget/logos/${PRODUCT}/sun`, dark: `https://desk.example.com/api/v1/widget/logos/${PRODUCT}/moon` });
  });

  it('writes its dates in UTC for a product without a calendar', async () => {
    expect((await directoryOf({}, {}, { slaOf: () => Promise.resolve(None) }).appearanceOf(PRODUCT)).timeZone).toBe('UTC');
  });

  it('is the default one for a product that is unknown or inactive', async () => {
    expect(await directoryOf({ pages: pages({ radius: 2, logo: { light: 'sun' } }) }).appearanceOf('019a0000-0000-7000-8000-0000000000a2')).toEqual(DEFAULT_PUBLIC_PAGE_APPEARANCE);
  });

  it('is the default one when it cannot be read: the customer still gets the page, and the log says so', async () => {
    const logger = new FakeAppLogger();
    const broken = { execute: () => Promise.reject(new TypeError('connection lost to db-1')) } as unknown as GetPublicWidgetAppearance;
    const look = await new ProductsPublicPageAppearanceDirectory(broken, URLS, SLA, logger).appearanceOf(PRODUCT);
    expect(look).toEqual(DEFAULT_PUBLIC_PAGE_APPEARANCE);
    expect(logger.warnings).toEqual([{ event: 'public_page_appearance_unavailable', fields: { productId: PRODUCT, code: 'TypeError' } }]);
  });
});
