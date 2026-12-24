import type { Ref } from 'vue';
import type { Topic } from '@tasuke/sdk';

/** The topics an article of a product may have (ADR-0170 §1), read through Dojo: whoever has no role in Desk reads them nowhere else. Nothing is read before the product is known. */
export function useDojoTopics(productId: Ref<string | undefined>) {
  const api = useApi();
  return useAsyncData(
    () => `dojo-topics-${productId.value ?? ''}`,
    async (): Promise<Topic[]> => (productId.value === undefined ? [] : (await api<{ items: Topic[] }>(`/api/knowledge/products/${encodeURIComponent(productId.value)}/topics`)).items),
    { watch: [productId] },
  );
}
