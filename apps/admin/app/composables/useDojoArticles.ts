import type { Ref } from 'vue';
import type { ArticleListItem } from '@tasuke/sdk';

/** The articles of a product as Dojo lists them (ADR-0170 §1, §9): for whoever writes in it, drafts and archived ones too. Nothing is read before the product is known. */
export function useDojoArticles(productId: Ref<string | undefined>) {
  const api = useApi();
  const read = async (): Promise<ArticleListItem[] | null> => (productId.value === undefined ? null : (await api<{ items: ArticleListItem[] }>('/api/knowledge/articles', { query: { productId: productId.value } })).items);
  const { data, error, refresh } = useAsyncData(() => `dojo-articles-${productId.value ?? ''}`, read, { watch: [productId] });
  /** Reads them again under what the agent is writing: a read that fails leaves the ones on screen, where `refresh` would take the page away. */
  async function reread(): Promise<void> {
    const asked = productId.value;
    const items = await read().catch(() => null);
    if (items !== null && productId.value === asked) data.value = items;
  }
  return { data, error, refresh, reread };
}
