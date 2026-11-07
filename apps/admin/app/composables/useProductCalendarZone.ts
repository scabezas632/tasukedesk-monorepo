import { ref, watch, type Ref } from 'vue';
import type { ProductSla } from '@tasuke/sdk';

/** The zones read in this window, by product: a calendar changes rarely, and every open ticket of a product needs the same one. */
const known = new Map<string, string>();

/**
 * ADR-0102 §5.4: the zone of a product's SLA calendar (ADR-0058), for the dual-time hint of a due moment. Read once per product from `GET /v1/products/{id}/sla` (any agent
 * with a role in it); unknown while it is read, and when it cannot be (the hint is then left out, never guessed).
 */
export function useProductCalendarZone(productId: Ref<string | undefined>): Ref<string | undefined> {
  const api = useApi();
  const zone = ref<string | undefined>();
  let generation = 0;
  watch(
    productId,
    async (id) => {
      const mine = ++generation;
      zone.value = id === undefined ? undefined : known.get(id);
      if (id === undefined || id === '' || known.has(id)) return;
      try {
        const sla = await api<ProductSla>(`/api/products/${encodeURIComponent(id)}/sla`);
        known.set(id, sla.calendar.timeZone);
        if (mine === generation) zone.value = sla.calendar.timeZone;
      } catch {
        // no hint: the due moment still shows in the agent's zone
      }
    },
    { immediate: true },
  );
  return zone;
}
