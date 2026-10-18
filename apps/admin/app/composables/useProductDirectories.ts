import { computed, shallowRef, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import { createLookup } from '../utils/directory';
import type { Directory, Lookup } from '../utils/directory';

/**
 * The names behind the ids of tickets from several products (the page of a company or of a contact spans every product of the viewer): the directory of each product present is read once,
 * and each ticket is named from its own product's (status names and agents belong to a product). A product not read yet, or that could not be read, has no lookup: its rows name the status by
 * its category and show a dash for the assignee. A failed product is asked again when the list of products changes (the next page of tickets, say). The API decides what each directory holds.
 */
export function productDirectories(fetchOne: (productId: string) => Promise<Directory>, productIds: Ref<readonly string[]>): { lookups: ComputedRef<ReadonlyMap<string, Lookup>> } {
  const loaded = shallowRef<ReadonlyMap<string, Directory>>(new Map());
  const asked = new Set<string>();
  watch(
    productIds,
    (ids) => {
      for (const id of new Set(ids)) {
        if (asked.has(id)) continue;
        asked.add(id);
        fetchOne(id).then(
          (directory) => void (loaded.value = new Map([...loaded.value, [id, directory]])),
          () => void asked.delete(id),
        );
      }
    },
    { immediate: true },
  );
  return { lookups: computed(() => new Map([...loaded.value].map(([id, directory]) => [id, createLookup(directory)]))) };
}

/** `productDirectories` through the BFF (`GET /api/products/:id/directory`). */
export function useProductDirectories(productIds: Ref<readonly string[]>): { lookups: ComputedRef<ReadonlyMap<string, Lookup>> } {
  const api = useApi();
  return productDirectories((productId) => api<Directory>(`/api/products/${encodeURIComponent(productId)}/directory`), productIds);
}
