import { computed } from 'vue';
import type { Ref } from 'vue';
import type { TicketTopicCount, TicketTopicCounts } from '@tasuke/sdk';
import { memberOfProduct } from '../utils/navigation';
import { useReportPeriod } from './useReportPeriod';

/**
 * ADR-0170 §4: how many tickets each topic had in the last 30 days, a hint of what to write. The tickets are Desk's: nothing is asked for who has no role there in the product, and there are none
 * while the read is pending or when it failed, so the page never waits for it nor says anything about it.
 */
export function useDojoTopicTickets(productId: Ref<string | undefined>) {
  const api = useApi();
  const { agent } = useWorkspace();
  const { period } = useReportPeriod();
  const member = computed(() => agent.value !== undefined && productId.value !== undefined && memberOfProduct(agent.value, productId.value));
  const { data } = useAsyncData(
    () => `dojo-topic-tickets-${productId.value ?? ''}-${member.value}`,
    async (): Promise<{ productId: string; counts: TicketTopicCount[] } | null> => {
      const id = productId.value;
      if (!member.value || id === undefined || period.value === undefined) return null;
      const { counts } = await api<TicketTopicCounts>('/api/tickets/topic-counts', { query: { productId: id, createdFrom: period.value.from, createdTo: period.value.to } });
      return { productId: id, counts };
    },
    { watch: [productId, member] },
  );
  /** Only those of the product asked about: the last ones read are still there while another product is read. */
  return computed<TicketTopicCount[]>(() => (member.value && data.value?.productId === productId.value ? (data.value?.counts ?? []) : []));
}
