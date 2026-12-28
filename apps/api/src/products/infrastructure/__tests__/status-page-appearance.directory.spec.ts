import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { parsePublicPageOptions } from '../../../shared/kernel/public-page-options.js';
import type { PublicPageOptions } from '../../../shared/kernel/public-page-options.js';
import type { OrganizationWidgetAppearanceReader } from '../../application/product-widget-appearance.js';
import { WidgetLogoUrls } from '../http/widget-logo-urls.js';
import { ProductsStatusPageAppearanceDirectory } from '../status-page-appearance.directory.js';

const URLS = new WidgetLogoUrls('https://status.example.com');
const pages = (input: unknown): PublicPageOptions => expectOk(parsePublicPageOptions(input));
const reading = (over: Partial<OrganizationWidgetAppearanceReader> = {}): OrganizationWidgetAppearanceReader => ({
  organizationOptions: () => Promise.resolve({}),
  organizationBrand: () => Promise.resolve({}),
  organizationPublicPages: () => Promise.resolve({}),
  ...over,
});

/** ADR-0173 §8, ADR-0163: the status pages are of no product: they look as the organization does. */
describe('the look of the status pages of an organization', () => {
  it('is what it set for its public pages over its brand, and nothing that only its widget has', async () => {
    const look = await new ProductsStatusPageAppearanceDirectory(
      reading({
        organizationOptions: () => Promise.resolve(pages({ radius: 20, theme: 'dark' })),
        organizationBrand: () => Promise.resolve(pages({ radius: 4, logo: { dark: 'moon' } })),
        organizationPublicPages: () => Promise.resolve(pages({ background: 'surface', logo: { light: 'sun' } })),
      }),
      URLS,
    ).appearanceOf(TEST_TENANT_ID);
    expect(look).toMatchObject({ background: 'surface', radius: 4, theme: DEFAULT_PUBLIC_PAGE_APPEARANCE.theme, timeZone: 'UTC' });
    expect(look.logo).toEqual({ light: `https://status.example.com/v1/widget/logos/${TEST_TENANT_ID}/sun`, dark: `https://status.example.com/v1/widget/logos/${TEST_TENANT_ID}/moon` });
  });

  it('takes its logos from where the page is, when that is a domain of its own', async () => {
    const organization = reading({ organizationBrand: () => Promise.resolve(pages({ logo: { light: 'sun' } })) });
    const look = await new ProductsStatusPageAppearanceDirectory(organization, URLS).appearanceOf(TEST_TENANT_ID, 'https://status.ibuilder.com/');
    const sun = `https://status.ibuilder.com/v1/widget/logos/${TEST_TENANT_ID}/sun`;
    expect(look.logo).toEqual({ light: sun, dark: sun });
  });

  it('is the one of Tasuke for an organization that set nothing', async () => {
    expect(await new ProductsStatusPageAppearanceDirectory(reading(), URLS).appearanceOf(TEST_TENANT_ID)).toEqual(DEFAULT_PUBLIC_PAGE_APPEARANCE);
  });

  it('is also that one when it cannot be read: who opens the page still learns how the service is, and the log says so', async () => {
    const logger = new FakeAppLogger();
    const broken = reading({ organizationBrand: () => Promise.reject(new TypeError('connection lost to db-1')) });
    expect(await new ProductsStatusPageAppearanceDirectory(broken, URLS, logger).appearanceOf(TEST_TENANT_ID)).toEqual(DEFAULT_PUBLIC_PAGE_APPEARANCE);
    expect(logger.warnings).toEqual([{ event: 'status_page_appearance_unavailable', fields: { code: 'TypeError' } }]);
  });
});
