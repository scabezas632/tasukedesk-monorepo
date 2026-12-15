import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { InternalRequestTargetList } from '@tasuke/sdk';

/** A product an internal request may go to. */
export interface RequestProduct {
  readonly id: string;
  readonly name: string;
}

/**
 * ADR-0151 §2: the products the condition «Producto de la solicitud» offers are the ones an internal request can go to (`GET /api/internal-request-targets`, the list the ticket's «Solicitud
 * interna» form offers), without the product of the rule: a request always goes to another one. Read once `wanted` is true (the rule runs on an internal request, or already tests one); `undefined`
 * until then, and when the list cannot be read, so a sentence says it did not read them rather than that a product is gone.
 */
export function useInternalRequestProducts(productId: Ref<string>, wanted: Ref<boolean>): Ref<readonly RequestProduct[] | undefined> {
  const products = ref<readonly RequestProduct[]>();
  let asked = false;
  watch(
    wanted,
    async (needed) => {
      if (!needed || asked) return;
      asked = true;
      try {
        const answer = await useApi()<InternalRequestTargetList | undefined>('/api/internal-request-targets');
        products.value = (answer?.items ?? []).filter((target) => target.id !== productId.value).map(({ id, name }) => ({ id, name }));
      } catch {
        asked = false;
      }
    },
    { immediate: true },
  );
  return products;
}
