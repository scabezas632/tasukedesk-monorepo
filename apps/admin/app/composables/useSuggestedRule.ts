import { ref, shallowRef, watch } from 'vue';
import type { Ref } from 'vue';
import type { AutomationRule, ReplySettings } from '@tasuke/sdk';
import { NEW_RULE, ruleInAddress, withRule } from '../utils/automation-address';
import { openingOf, suggestedTopic, withoutSuggestion } from '../utils/missing-fields-suggestion';
import type { SuggestedRule } from '../utils/missing-fields-suggestion';

/**
 * ADR-0145 §4: the rule «Automatizaciones» opens its editor with when the address asks for a suggestion, worked out once the rules are read. The address then names the rule
 * instead of the suggestion, as for any other one, so a reload opens it as it is saved; once it names another, or none, the suggestion is dropped. `settled` is when the
 * list may mount: at once for an address that suggests nothing. The customer's language comes from the product's reply settings, Spanish when they cannot be read: it is a
 * text the admin reads before saving.
 */
export function useSuggestedRule(productId: Ref<string | undefined>, rules: Ref<readonly AutomationRule[] | undefined>): { readonly opening: Ref<SuggestedRule | undefined>; readonly settled: Ref<boolean> } {
  const api = useApi();
  const route = useRoute();
  const router = useRouter();
  const opening = shallowRef<SuggestedRule>();
  const settled = ref(suggestedTopic(route.query) === undefined);
  let used = settled.value;
  const languageOf = (id: string): Promise<ReplySettings['customerLanguage']> =>
    api<ReplySettings>(`/api/products/${encodeURIComponent(id)}/reply-settings`).then((settings) => settings.customerLanguage, () => 'es' as const);
  const stop = watch(
    [productId, rules],
    async ([id, read]) => {
      if (used || id === undefined || read === undefined) return;
      const query = route.query;
      const language = await languageOf(id);
      if (used || productId.value !== id) return;
      used = true;
      stop();
      const suggested = openingOf(query, rules.value ?? read, language);
      opening.value = suggested;
      await router.replace({ path: route.path, query: withRule(withoutSuggestion(query), suggested === undefined ? undefined : (suggested.ruleId ?? NEW_RULE)) });
      settled.value = true;
    },
    { immediate: true },
  );
  watch(
    () => ruleInAddress(route.query),
    (rule) => {
      if (opening.value !== undefined && rule !== (opening.value.ruleId ?? NEW_RULE)) opening.value = undefined;
    },
    { flush: 'sync' },
  );
  return { opening, settled };
}
