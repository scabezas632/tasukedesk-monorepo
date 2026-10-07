import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentRow } from './ports/agent.reader.js';

/** A product id as it is compared: the canonical spelling of a UUID, or the lower-cased text for what is not one (it then matches nothing real). */
const keyOf = (productId: string): string => canonicalUuid(productId) ?? productId.trim().toLowerCase();

/**
 * Which agents a caller may read (ADR-0036): all of them (a PLATFORM_ADMIN) or those that hold a role in one of the products the caller administers (a PRODUCT_ADMIN).
 * What a restricted caller reads of an agent is cut to those products: the roles an agent holds elsewhere belong to the other products.
 */
export class AgentReadScope {
  private constructor(private readonly products: ReadonlySet<string> | undefined) {}

  static unrestricted(): AgentReadScope {
    return new AgentReadScope(undefined);
  }

  static ofProducts(productIds: readonly string[]): AgentReadScope {
    return new AgentReadScope(new Set(productIds.map(keyOf)));
  }

  get unrestricted(): boolean {
    return this.products === undefined;
  }

  /** May the caller ask for the agents of this product (any spelling of its id)? */
  covers(productId: string): boolean {
    return this.products === undefined || this.products.has(keyOf(productId));
  }

  /** Does the agent hold a role in a product of the scope? */
  sees(row: AgentRow): boolean {
    return this.products === undefined || row.memberships.some((m) => this.covers(m.productId));
  }

  /** The agent as the caller may read it: the roles in the products out of scope are left out. */
  view(row: AgentRow): AgentRow {
    return this.products === undefined ? row : { ...row, memberships: row.memberships.filter((m) => this.covers(m.productId)) };
  }
}
