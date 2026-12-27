import { computed, watch } from 'vue';
import type { Bulletin, TicketListItem } from '@tasuke/sdk';
import { agentHelpDesks } from '../utils/bulletin-tickets';
import { createPagedList } from '../utils/paged-list';
import { useProductDirectories } from './useProductDirectories';

const SHOWN = 3;

/**
 * ADR-0173 §5: the tickets linked to a bulletin, for its card and for the dialogs that open from it. Who has a role in Desk (`member`) reads the newest ones, and who is in a help desk
 * (`helpDesks`) links more and answers those of its product. Who has none only reads the numbers, and no ticket is asked for them.
 */
export function useBulletinTickets(bulletin: () => Bulletin) {
  const { agent, productList: products } = useWorkspace();
  const member = computed(() => (agent.value?.memberships.length ?? 0) > 0);
  const { lookups } = useProductDirectories(computed(() => (member.value ? products.value.map((product) => product.id) : [])));
  const helpDesks = computed<ReadonlyMap<string, string>>(() => (agent.value === undefined ? new Map() : agentHelpDesks(agent.value, products.value, lookups.value)));
  const teamIds = computed(() => [...helpDesks.value.values()]);
  /** Who answers the tickets of a product: the agent, its team, or nobody knows until the teams of a product of the agent are read. */
  function answeredBy(productId: string): 'agent' | 'team' | undefined {
    if (helpDesks.value.has(productId)) return 'agent';
    const pending = agent.value?.memberships.some((membership) => membership.productId === productId) === true && !lookups.value.has(productId);
    return pending ? undefined : 'team';
  }

  const list = createPagedList<TicketListItem>({ api: useApi(), url: '/api/tickets', limit: SHOWN });
  let read: string | undefined;
  function load(): void {
    const { id, linkedTicketCount } = bulletin();
    if (!member.value || linkedTicketCount === null) return;
    if (read === id) return void list.reload();
    read = id;
    void list.load({ bulletinId: id, sort: 'newest' });
  }
  watch([member, () => bulletin().id, () => bulletin().linkedTicketCount], load, { immediate: true });

  return { agent, member, helpDesks, teamIds, answeredBy, lookups, products, list, load };
}
export type BulletinTickets = ReturnType<typeof useBulletinTickets>;
