import type { Option } from '../../../shared/kernel/result.js';
import type { AcademyPortalOwner } from '../../domain/academy-portal.js';

/** What a portal takes from the product or the group it is of. */
export interface AcademyPortalOwnerFacts {
  readonly name: string;
  /** Whether it says how it signs its customers (ADR-0023, ADR-0116 §2), without which nobody could be let in. */
  readonly identified: boolean;
  /** `false` for a product that is turned off, which lets no customer in. */
  readonly active: boolean;
}

/** Implemented by the products context. */
export interface AcademyPortalOwners {
  /** `None` for one that does not exist in the organization. */
  find(owner: AcademyPortalOwner): Promise<Option<AcademyPortalOwnerFacts>>;
  /** The products whose articles its academy has, but those that are off: itself, or the ones of the group. None for one that does not exist. */
  productsOf(owner: AcademyPortalOwner): Promise<readonly string[]>;
  /** The groups that have the product, oldest first: the academy of each one has its articles. */
  groupsWith(productId: string): Promise<readonly string[]>;
}
