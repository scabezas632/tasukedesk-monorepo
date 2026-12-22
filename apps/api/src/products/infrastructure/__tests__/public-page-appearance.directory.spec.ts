import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { parseWidgetAppearance } from '../../../shared/kernel/widget-appearance.js';
import type { BrandOptions, WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../ticketing/application/ports/public-page-appearance.directory.js';
import { GetPublicWidgetAppearance } from '../../application/public-widget-appearance.js';
import { WidgetLogoUrls } from '../http/widget-logo-urls.js';
import { ProductsPublicPageAppearanceDirectory } from '../public-page-appearance.directory.js';

const PRODUCT = '019a0000-0000-7000-8000-0000000000a1';
const options = (input: unknown): WidgetAppearanceOptions => expectOk(parseWidgetAppearance(input));

/** ADR-0163 §2: the public page of a product wears its brand, the organization's where the product sets none; the theme is still its widget's. */
describe('the look of the public pages of a product', () => {
  const directoryOf = (brand: BrandOptions, organizationBrand: BrandOptions = {}, widget: WidgetAppearanceOptions = {}, organizationWidget: WidgetAppearanceOptions = {}) =>
    new ProductsPublicPageAppearanceDirectory(
      new GetPublicWidgetAppearance(
        {
          productOf: (key) => Promise.resolve(key === PRODUCT ? Some({ tenantId: TEST_TENANT_ID, productId: PRODUCT, name: 'Billing', options: widget, brand }) : None),
          groupOf: () => Promise.resolve(None),
        },
        { organizationOptions: () => Promise.resolve(organizationWidget), organizationBrand: () => Promise.resolve(organizationBrand) },
      ),
      new WidgetLogoUrls('https://desk.example.com/api/'),
    );

  it('is its own brand, then the organization\'s, then the default, in the theme of its widget', async () => {
    const look = await directoryOf(options({ colors: { light: { accent: '#0f766e' } } }), options({ radius: 2 }), options({ theme: 'auto' }), options({ theme: 'dark' })).appearanceOf(PRODUCT);
    expect(look).toMatchObject({ radius: 2, theme: 'auto' });
    expect(look.colors.light).toMatchObject({ accent: '#0f766e', headerBackground: '#0f766e', surface: DEFAULT_PUBLIC_PAGE_APPEARANCE.colors.light.surface });
  });

  it('is not changed by what the widget replaces for itself', async () => {
    const look = await directoryOf(options({ radius: 3 }), {}, options({ radius: 20, colors: { light: { accent: '#ff0000' } }, logo: { light: 'widget-only' } }), options({ radius: 24 })).appearanceOf(PRODUCT);
    expect(look).toEqual({ ...DEFAULT_PUBLIC_PAGE_APPEARANCE, radius: 3 });
  });

  it('names the logos by the address the widget loads them from', async () => {
    const look = await directoryOf(options({ logo: { light: 'sun' } }), options({ logo: { dark: 'moon' } })).appearanceOf(PRODUCT);
    expect(look.logo).toEqual({ light: `https://desk.example.com/api/v1/widget/logos/${PRODUCT}/sun`, dark: `https://desk.example.com/api/v1/widget/logos/${PRODUCT}/moon` });
  });

  it('is the default one, with no logo, for a product whose widget shows nothing: unknown or inactive', async () => {
    expect(await directoryOf(options({ radius: 2, logo: { light: 'sun' } })).appearanceOf('019a0000-0000-7000-8000-0000000000a2')).toEqual(DEFAULT_PUBLIC_PAGE_APPEARANCE);
  });

  it('is the default one when it cannot be read: the customer still gets the form, and the log says so', async () => {
    const logger = new FakeAppLogger();
    const broken = { execute: () => Promise.reject(new TypeError('connection lost to db-1')) } as unknown as GetPublicWidgetAppearance;
    const look = await new ProductsPublicPageAppearanceDirectory(broken, new WidgetLogoUrls('https://desk.example.com/api/'), logger).appearanceOf(PRODUCT);
    expect(look).toEqual(DEFAULT_PUBLIC_PAGE_APPEARANCE);
    expect(logger.warnings).toEqual([{ event: 'public_page_appearance_unavailable', fields: { productId: PRODUCT, code: 'TypeError' } }]);
  });
});
