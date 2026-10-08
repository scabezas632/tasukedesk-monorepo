import { shallowRef, watch } from 'vue';
import type { Ref, ShallowRef } from 'vue';

interface Loadable {
  load: () => Promise<void>;
}

/**
 * One workflow store per product, created (and its workflow read) the first time the screen can be shown, that is, when the agent administers the product. It is kept while the product stays,
 * even if the screen flickers through a refresh of the names, so a draft is never lost to a reload; the moment the product changes the old store goes, so its draft is never shown under
 * another product, and the new product gets a store of its own once its screen can be shown.
 */
export function useWorkflowStoreFor<S extends Loadable>(options: {
  readonly productId: Ref<string | undefined>;
  readonly state: Ref<string>;
  readonly create: (productId: string) => S;
}): ShallowRef<S | undefined> {
  const store = shallowRef<S>();
  let storeFor: string | undefined;
  watch(
    () => [options.productId.value, options.state.value] as const,
    ([id, current]) => {
      if (storeFor !== id) {
        storeFor = undefined;
        store.value = undefined;
      }
      if (id === undefined || current !== 'ready' || storeFor === id) return;
      storeFor = id;
      store.value = options.create(id);
      void store.value.load();
    },
    { immediate: true },
  );
  return store;
}
