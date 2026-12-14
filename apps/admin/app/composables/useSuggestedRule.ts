import { ref, shallowRef, watch } from 'vue';
import type { Ref } from 'vue';
import type { AutomationRule, ReplySettings } from '@tasuke/sdk';
import { openingOf, suggestedTopic, withoutSuggestion } from '../utils/missing-fields-suggestion';
import type { SuggestedRule } from '../utils/missing-fields-suggestion';

/**
 * ADR-0145 §4: the rule «Automatizaciones» opens its editor with when the address asks for a suggestion, worked out once the rules are read. The address loses the
 * suggestion as soon as it is used, so a reload shows the list. `settled` is when the list may mount: at once for an address that suggests nothing. The customer's
 * language comes from the product's reply settings, Spanish when they cannot be read: it is a text the admin reads before saving.
 */
export function useSuggestedRule(productId: Ref<string | undefined>, rules: Ref<readonly AutomationRule[] | undefined>): { readonly opening: Ref<SuggestedRule | undefined>; readonly settled: Ref<boolean> } {
  const api = useApi();
  const route = useRoute();
  const router = useRouter();
  const opening = shallowRef<SuggestedRule>();
  const settled = ref(suggestedTopic(route.query) === undefined);
  const languageOf = (id: string): Promise<ReplySettings['customerLanguage']> =>
    api<ReplySettings>(`/api/products/${encodeURIComponent(id)}/reply-settings`).then((settings) => settings.customerLanguage, () => 'es' as const);
  const stop = watch(
    [productId, rules],
    async ([id, read]) => {
      if (settled.value || id === undefined || read === undefined) return;
      const query = route.query;
      const language = await languageOf(id);
      if (settled.value || productId.value !== id) return;
      opening.value = openingOf(query, rules.value ?? read, language);
      settled.value = true;
      stop();
      await router.replace({ path: route.path, query: withoutSuggestion(query) });
    },
    { immediate: true },
  );
  return { opening, settled };
}
