import type { PublicPageAppearance } from '../../../shared/kernel/public-page-appearance.js';

/** How the public pages of an organization look (ADR-0163): its brand with what it chose for its public pages, and the Tasuke look when that cannot be read. */
export interface StatusPageAppearanceDirectory {
  /** `base`: what the address of the page begins with when it is at a domain of its own, which its logo loads from. Left out, it loads from where the other public pages are. */
  appearanceOf(tenantId: string, base?: string): Promise<PublicPageAppearance>;
}
