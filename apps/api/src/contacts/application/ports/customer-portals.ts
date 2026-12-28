import type { Option } from '../../../shared/kernel/result.js';
import type { CustomerIdentityOwner } from './customer-token.verifier.js';

/** A portal where customers enter with the account of their product (ADR-0176), as who lets them in needs it. */
export interface CustomerPortal {
  /** Whose customers enter: those of a product or of a group. */
  readonly owner: CustomerIdentityOwner;
  /** The page of the product that says who its customer is. Always `https`. */
  readonly signInUrl: string;
  /** Since when it is on there: a session or a return from before is of no use. */
  readonly onSince: Date;
}

/** Implemented by the knowledge context, whose academy the portals show. */
export interface CustomerPortals {
  /** The portal that is on in a domain of the organization. */
  onAt(domain: string): Promise<Option<CustomerPortal>>;
}
