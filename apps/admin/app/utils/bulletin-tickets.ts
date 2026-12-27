import type { AgentMe, Bulletin, Product, TicketListItem } from '@tasuke/sdk';
import { bulletinSince } from './bulletins';
import type { Lookup } from './directory';
import { helpDeskTeams } from './escalations';

/** The tickets of a bulletin as the panel asks for them (ADR-0173 §5). The API decides which ones the agent sees. */

/** At most this many are linked at once: the bound of a bulk action. */
export const LINK_LIMIT = 100;
export const LINKED_PAGE_SIZE = 30;

const DAY = 24 * 60 * 60 * 1000;

/** What may be linked from the bulletin: open, without one, of those help desks, since it began and, once closed, until a day after. */
export function linkCandidateFilters(bulletin: Bulletin, ownerTeamIds: readonly string[]): Record<string, string | string[]> {
  const since = bulletinSince(bulletin);
  return {
    bulletinId: 'none',
    ownerTeamId: [...ownerTeamIds],
    statusCategory: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'],
    ...(since === null ? {} : { createdFrom: since }),
    ...(bulletin.closedAt === null ? {} : { createdTo: new Date(Date.parse(bulletin.closedAt) + DAY).toISOString() }),
  };
}

/** The help desk of the agent in each of these products, by the id of the product; a product has one. Those whose directory is not read yet are not there. */
export const agentHelpDesks = (agent: AgentMe, products: readonly Pick<Product, 'id'>[], lookups: ReadonlyMap<string, Lookup>): Map<string, string> =>
  new Map(products.flatMap(({ id }) => helpDeskTeams(agent, id, lookups.get(id)?.teams() ?? []).map((team): [string, string] => [id, team.id])));

/** The name of the status in its product, else the category while the directory is not read. */
export const linkedStatusWords = (ticket: Pick<TicketListItem, 'productId' | 'statusId' | 'statusCategory'>, lookups: ReadonlyMap<string, Lookup>, t: (key: string) => string): string =>
  lookups.get(ticket.productId)?.statusName(ticket.statusId) ?? t(`tickets.category.${ticket.statusCategory}`);

/** The names of the products, only when the rows are of more than one. */
export function productNamesOf(tickets: readonly Pick<TicketListItem, 'productId'>[], products: readonly Pick<Product, 'id' | 'name'>[]): (productId: string) => string | undefined {
  const several = new Set(tickets.map((ticket) => ticket.productId)).size > 1;
  return (productId) => (several ? products.find((product) => product.id === productId)?.name : undefined);
}
