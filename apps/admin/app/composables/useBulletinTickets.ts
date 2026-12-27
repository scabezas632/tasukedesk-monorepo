import { computed, watch } from 'vue';
import type { Bulletin, TicketListItem } from '@tasuke/sdk';
import { agentHelpDeskIds } from '../utils/bulletin-tickets';
import { createPagedList } from '../utils/paged-list';
import { useProductDirectories } from './useProductDirectories';

const SHOWN = 3;

/**
 * ADR-0173 §5: the tickets linked to a bulletin, for its card and for the dialogs that open from it. Who has a role in Desk (`member`) reads the newest ones, and who is in a help desk
 * (`teamIds`) links more. Who has none only reads the number, and no ticket is asked for them.
 */
export function useBulletinTickets(bulletin: () => Bulletin) {
  const { agent, productList: products } = useWorkspace();
  const member = computed(() => (agent.value?.memberships.length ?? 0) > 0);
  const { lookups } = useProductDirectories(computed(() => (member.value ? products.value.map((product) => product.id) : [])));
  const teamIds = computed(() => (agent.value === undefined ? [] : agentHelpDeskIds(agent.value, products.value, lookups.value)));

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

  return { member, teamIds, lookups, products, list, load };
}
export type BulletinTickets = ReturnType<typeof useBulletinTickets>;
