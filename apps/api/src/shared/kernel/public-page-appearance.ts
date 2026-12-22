import { DEFAULT_PUBLIC_PAGES } from './public-page-options.js';
import type { ResolvedPublicPages } from './public-page-options.js';

/** What a public page shows of a product (ADR-0163 §5): its look and its texts, with every option decided, where its logos are served, and where its dates are written. */
export interface PublicPageAppearance extends Omit<ResolvedPublicPages, 'logo'> {
  /** The absolute URL of the logo of each theme; `null` without one. */
  readonly logo: { readonly light: string | null; readonly dark: string | null };
  /** ADR-0163 §8: the zone of the product's calendar; `UTC` when it has none. */
  readonly timeZone: string;
}

/** The Tasuke look, of a page that cannot name a product. */
export const DEFAULT_PUBLIC_PAGE_APPEARANCE: PublicPageAppearance = { ...DEFAULT_PUBLIC_PAGES, logo: { light: null, dark: null }, timeZone: 'UTC' };
