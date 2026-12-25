import type { PublicPageAppearance } from '../../../shared/kernel/public-page-appearance.js';

/** How a product looks outside the panel (ADR-0163), and the zone its dates are written in: what a certificate takes from it (ADR-0170 §7). Implemented by products; the default look without one. */
export interface KnowledgeAppearanceDirectory {
  appearanceOf(productId: string): Promise<PublicPageAppearance>;
}
