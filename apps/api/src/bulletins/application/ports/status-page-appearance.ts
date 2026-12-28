import type { PublicPageAppearance } from '../../../shared/kernel/public-page-appearance.js';

/** How the public pages of an organization look (ADR-0163): its brand with what it chose for its public pages, and the Tasuke look when that cannot be read. */
export interface StatusPageAppearanceDirectory {
  appearanceOf(tenantId: string): Promise<PublicPageAppearance>;
}
