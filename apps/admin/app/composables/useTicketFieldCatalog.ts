import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { CustomFieldCatalog } from '@tasuke/sdk';

/**
 * ADR-0118 §10: the custom field catalog of an open ticket's product, read when the product changes, for the «Campos» section and the history of the ticket. A catalog
 * that cannot be read is `undefined`: the values are then shown by their keys, read-only. An answer for a product the ticket left is dropped.
 */
export function useTicketFieldCatalog(productId: Ref<string | undefined>): Ref<CustomFieldCatalog | undefined> {
  const api = useApi();
  const catalog = ref<CustomFieldCatalog>();
  let generation = 0;
  watch(
    productId,
    async (id) => {
      const mine = ++generation;
      catalog.value = undefined;
      if (id === undefined || id === '') return;
      try {
        const read = await api<CustomFieldCatalog>(`/api/products/${encodeURIComponent(id)}/custom-fields`);
        if (mine === generation) catalog.value = read;
      } catch {
        if (mine === generation) catalog.value = undefined;
      }
    },
    { immediate: true },
  );
  return catalog;
}
