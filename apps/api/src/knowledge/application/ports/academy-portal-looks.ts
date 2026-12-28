import type { PublicPageAppearance } from '../../../shared/kernel/public-page-appearance.js';
import type { AcademyPortalOwner } from '../../domain/academy-portal.js';

/** ADR-0176 §3: how the page of a portal looks, which nobody sets up again: as the public pages of the product, or as the widget of the group. Implemented by the products context. */
export interface AcademyPortalLooks {
  /** `base` is the address of the portal, from which its logos load: its page takes nothing from another. Without it, that of the installation, where they are seen before the portal is on. */
  lookOf(owner: AcademyPortalOwner, base?: string): Promise<PublicPageAppearance>;
}
