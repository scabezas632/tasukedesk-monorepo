import type { Ref } from 'vue';
import type { CourseListItem } from '@tasuke/sdk';

/** The courses of a product, as its paths show and take them (ADR-0177 §3). Nothing is read before the product is known. */
export function useDojoCourses(productId: Ref<string | undefined>) {
  const api = useApi();
  const read = async (): Promise<CourseListItem[] | null> => (productId.value === undefined ? null : (await api<{ items: CourseListItem[] }>('/api/knowledge/courses', { query: { productId: productId.value } })).items);
  const { data, error, refresh } = useAsyncData(() => `dojo-path-courses-${productId.value ?? ''}`, read, { watch: [productId] });
  /** Reads them again under what the agent is writing: a read that fails leaves the ones on screen. */
  async function reread(): Promise<void> {
    const asked = productId.value;
    const items = await read().catch(() => null);
    if (items !== null && productId.value === asked) data.value = items;
  }
  return { data, error, refresh, reread };
}
