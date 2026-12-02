import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { ProductSla } from '@tasuke/sdk';

/**
 * Whether the SLA of a product measures the first response (ADR-0135 §1), read from `/api/products/:productId/sla` whenever the product changes: the rule editor warns about
 * a condition on that clock when it does not. It is `true` (measured) until the answer arrives and when it cannot be read: the warning only ever says what the API confirmed.
 * Each read takes the next number, and only the answer of the latest one is kept.
 */
export function useProductSla(productId: Ref<string | undefined>): Ref<boolean> {
  const api = useApi();
  const measured = ref(true);
  let generation = 0;
  watch(
    productId,
    async (id) => {
      const mine = ++generation;
      measured.value = true;
      if (id === undefined || id === '') return;
      try {
        const read = await api<ProductSla>(`/api/products/${encodeURIComponent(id)}/sla`);
        if (mine === generation) measured.value = read.measureFirstResponse;
      } catch {
        if (mine === generation) measured.value = true;
      }
    },
    { immediate: true },
  );
  return measured;
}
