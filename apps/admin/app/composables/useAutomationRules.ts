import { ref, watch, type Ref } from 'vue';
import type { AutomationRule, AutomationRuleList } from '@tasuke/sdk';
import { problemCode } from '../utils/problem';

export interface AutomationRuleActions {
  enable(ruleId: string): Promise<{ ok: boolean; code?: string }>;
  disable(ruleId: string): Promise<{ ok: boolean; code?: string }>;
}

/**
 * The automation rules of a product (ADR-0085 §7, §10): read through the BFF, enable and disable for its PRODUCT_ADMIN. Creating, editing and reordering stay on the page that owns the list.
 */
export function useAutomationRules(productId: Ref<string | undefined>, active: Ref<boolean> = ref(true)) {
  const api = useApi();
  const items = ref<readonly AutomationRule[]>([]);
  const orderVersion = ref(0);
  const status = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const code = ref<string>();
  let generation = 0;

  const refresh = async (): Promise<void> => {
    const product = productId.value;
    const mine = ++generation;
    if (product === undefined) {
      items.value = [];
      orderVersion.value = 0;
      status.value = 'idle';
      return;
    }
    if (status.value !== 'ready') status.value = 'loading';
    code.value = undefined;
    try {
      const list = await api<AutomationRuleList>(`/api/products/${product}/automation-rules`);
      if (mine !== generation) return;
      items.value = list.items;
      orderVersion.value = list.version;
      status.value = 'ready';
    } catch (error) {
      if (mine !== generation) return;
      code.value = problemCode(error);
      status.value = 'error';
    }
  };

  watch([productId, active], () => {
    if (!active.value) {
      generation++;
      items.value = [];
      orderVersion.value = 0;
      status.value = 'idle';
      code.value = undefined;
      return;
    }
    void refresh();
  }, { immediate: true });

  const mutateToggle = async (ruleId: string, on: boolean): Promise<{ ok: boolean; code?: string }> => {
    if (productId.value === undefined) return { ok: false, code: 'UNKNOWN' };
    try {
      await api(`/api/products/${productId.value}/automation-rules/${ruleId}/${on ? 'enable' : 'disable'}`, { method: 'POST' });
      await refresh();
      return { ok: true };
    } catch (error) {
      return { ok: false, code: problemCode(error) };
    }
  };

  const actions: AutomationRuleActions = {
    enable: (ruleId) => mutateToggle(ruleId, true),
    disable: (ruleId) => mutateToggle(ruleId, false),
  };

  return { items, orderVersion, status, code, refresh, actions };
}
