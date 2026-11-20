import { computed } from 'vue';
import type { Ref } from 'vue';
import type { CustomFieldCatalog } from '@tasuke/sdk';

/**
 * The custom field catalog of a product (ADR-0118 §2), read through the BFF once per product and shared by the screens that show it (the «Formulario» page, the topics, a
 * ticket's «Campos») through the key, so a change made on one is seen on the others after `refresh`. Every agent with a role in the product reads it; `catalog` is `undefined`
 * until it is there, or when there is no product.
 */
export function useCustomFieldCatalog(productId: Ref<string | undefined>) {
  const api = useApi();
  const { data, status, error, refresh } = useAsyncData(
    () => `custom-fields-${productId.value ?? 'none'}`,
    () => (productId.value === undefined ? Promise.resolve(null) : api<CustomFieldCatalog>(`/api/products/${encodeURIComponent(productId.value)}/custom-fields`)),
    { watch: [productId] },
  );
  return {
    catalog: computed(() => data.value ?? undefined),
    ready: computed(() => data.value !== null && data.value !== undefined),
    status,
    error,
    refresh,
  };
}
