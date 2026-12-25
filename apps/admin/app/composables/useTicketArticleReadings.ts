import { shallowRef, watch } from 'vue';
import type { TicketArticleReading, TicketArticleReadingList } from '@tasuke/sdk';
import { useApi } from './useApi';

/**
 * ADR-0170 §4: what the customer read before their ticket, read once per ticket for the pane and for «Insertar artículo». A new ticket empties the list, an older answer never wins and a
 * failed read shows nothing.
 */
export function useTicketArticleReadings(ticketId: () => string | undefined) {
  const api = useApi();
  const items = shallowRef<readonly TicketArticleReading[]>([]);
  let request = 0;
  watch(
    ticketId,
    async (id) => {
      const mine = (request += 1);
      items.value = [];
      if (id === undefined) return;
      try {
        const answer = await api<TicketArticleReadingList>(`/api/knowledge/tickets/${encodeURIComponent(id)}/readings`);
        if (mine === request) items.value = answer.items;
      } catch {
        // A courtesy of the ticket: it works without it.
      }
    },
    { immediate: true },
  );
  return items;
}
