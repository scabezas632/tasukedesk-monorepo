import { ref, watch, type Ref } from 'vue';
import type { AutomationRuleLabelList } from '@tasuke/sdk';

/** ADR-0085 §5: resolve automation rule ids to names for ticket activity and messages. */
export function useAutomationRuleNames(productId: Ref<string | undefined>, refresh: Ref<number> = ref(0)) {
  const api = useApi();
  const names = ref<Readonly<Record<string, string>>>({});
  let generation = 0;

  watch(
    [productId, refresh],
    async ([id]) => {
      const mine = ++generation;
      if (id === undefined || id === '') {
        names.value = {};
        return;
      }
      try {
        const list = await api<AutomationRuleLabelList>(`/api/products/${encodeURIComponent(id)}/automation-rules/labels`);
        if (mine !== generation) return;
        names.value = Object.fromEntries(list.items.map((item) => [item.id, item.name]));
      } catch {
        if (mine !== generation) return;
        names.value = {};
      }
    },
    { immediate: true },
  );

  return (ruleId: string): string | undefined => names.value[ruleId];
}
