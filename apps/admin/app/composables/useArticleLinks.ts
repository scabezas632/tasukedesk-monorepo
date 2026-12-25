import { ref, watch } from 'vue';
import type { ArticleLink, ArticleLinkList } from '@tasuke/sdk';
import { useApi } from './useApi';

/** The product whose articles a reply may link, and the topic of its ticket, whose articles go first. */
export interface ArticleLinkSource {
  readonly productId: string;
  readonly topicId: string | null;
}

/** ADR-0170 §4: the articles of the product that say `q`, or all it offers without it. The words travel in the body: they may name a customer. */
export const askArticleLinks = (api: typeof $fetch, { productId, topicId }: ArticleLinkSource, q: string): Promise<ArticleLinkList> =>
  api<ArticleLinkList>(`/api/knowledge/products/${encodeURIComponent(productId)}/article-links`, { method: 'POST', body: { q, topicId } });

/**
 * What an open composer may link: read when `source` is known and when it changes, never because the ticket was read again. Nothing while it is read, or when it could not be.
 */
export function useArticleLinks(source: () => ArticleLinkSource | undefined) {
  const api = useApi();
  const offered = ref<readonly ArticleLink[]>([]);
  let request = 0;
  watch(
    [() => source()?.productId, () => source()?.topicId],
    async () => {
      const [mine, asked] = [(request += 1), source()];
      offered.value = [];
      if (asked === undefined) return;
      try {
        const { items } = await askArticleLinks(api, asked, '');
        if (mine === request) offered.value = items;
      } catch {
        // The reply is written without it.
      }
    },
    { immediate: true },
  );
  return offered;
}
