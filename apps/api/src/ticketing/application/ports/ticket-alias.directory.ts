import type { Option } from '../../../shared/kernel/result.js';

/** An alias of a product group as `OpenTicket` reads it (ADR-0116 §6, §8): where the ticket opens and what it records. */
export interface TicketAlias {
  /** The product the ticket opens in: the alias's, never the key's. */
  readonly productId: string;
  /** The level-1 topic of that product the alias points to: the ticket's topic when the customer chose none, and the root of the ones they may choose. */
  readonly topicId: string;
  /** What the customer read when they chose it; the ticket keeps it as it is now (ADR-0116, Consecuencias). Text an administrator wrote: never in an event or a log. */
  readonly label: string;
  /** ADR-0116 §10: offered now (its product active, its topic an active level-1 topic). One that is not is kept by the group but opens no ticket. */
  readonly offered: boolean;
}

/**
 * ADR-0116 §9: the aliases of a product group, by the group of the customer's token and the alias they chose. The products context implements it over its groups;
 * ticketing never imports its domain. `None` for an alias the group does not have (another group's, removed, unknown) and for a value that is not an id.
 */
export interface TicketAliasDirectory {
  aliasOf(groupId: string, aliasId: string): Promise<Option<TicketAlias>>;
}
