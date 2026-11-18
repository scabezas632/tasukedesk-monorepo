import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { ProductAlias, ProductAliasList } from '@tasuke/sdk';

/**
 * The aliases of the product groups that point at a product (ADR-0116 §14, §15), read from `/api/products/:productId/aliases` whenever the product changes: the rule
 * editor's alias condition and the report filters choose from them. A failed read leaves the list empty (`status` says so): the screens work without it. Each read takes
 * the next number, and only the answer of the latest one is kept.
 */
export function useProductAliases(productId: Ref<string | undefined>) {
  const api = useApi();
  const aliases = ref<ProductAlias[]>([]);
  const status = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  let generation = 0;

  async function read(): Promise<void> {
    const mine = ++generation;
    const id = productId.value;
    aliases.value = [];
    if (id === undefined || id === '') {
      status.value = 'idle';
      return;
    }
    status.value = 'loading';
    try {
      const found = await api<ProductAliasList>(`/api/products/${id}/aliases`);
      if (mine !== generation) return;
      aliases.value = [...found.items];
      status.value = 'ready';
    } catch {
      if (mine === generation) status.value = 'error';
    }
  }

  watch(productId, () => void read(), { immediate: true });
  return { aliases, status, read };
}
