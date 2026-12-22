import { DEFAULT_PUBLIC_PAGES as SDK_DEFAULTS, PUBLIC_PAGE_TEXT_LIMITS, resolvePublicPages as resolveInSdk } from '../../../packages/sdk/src/public-pages.js';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PUBLIC_PAGES, parsePublicPageOptions, resolvePublicPages } from '../src/shared/kernel/public-page-options.js';
import { parseBrand } from '../src/shared/kernel/widget-appearance.js';
import { expectOk } from './support/result.js';

/** ADR-0163 §5: the SDK previews the public pages with its own copy of the resolution, since it depends on nothing of the API: both are compared here. */
describe('the public pages the SDK previews', () => {
  it('have the defaults of the API', () => {
    expect(SDK_DEFAULTS).toEqual(DEFAULT_PUBLIC_PAGES);
  });

  it('take the same texts within the same limits', () => {
    for (const [text, limit] of Object.entries(PUBLIC_PAGE_TEXT_LIMITS)) {
      expect(parsePublicPageOptions({ texts: { es: { [text]: 'a'.repeat(limit) } } }).isOk(), text).toBe(true);
      expect(parsePublicPageOptions({ texts: { es: { [text]: 'a'.repeat(limit + 1) } } }).isErr(), text).toBe(true);
    }
  });

  it('resolve every level as the API does', () => {
    const levels = {
      product: expectOk(parsePublicPageOptions({ header: 'name', colors: { dark: { ink: '#abcdef' } }, texts: { en: { footer: 'Ours' } } })),
      productBrand: expectOk(parseBrand({ radius: 3, logo: { light: 'sun' } })),
      organization: expectOk(parsePublicPageOptions({ background: 'brand', rating: 'numbers', theme: 'auto', radius: 8, texts: { en: { footer: 'Theirs', formTitle: 'Your data' } } })),
      organizationBrand: expectOk(parseBrand({ colors: { light: { accent: '#0f766e' } }, logo: { dark: 'moon' } })),
    };
    expect(resolveInSdk(JSON.parse(JSON.stringify(levels)) as Parameters<typeof resolveInSdk>[0])).toEqual(resolvePublicPages(levels));
  });
});
