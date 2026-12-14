import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { AutomationRule, MailboxList } from '@tasuke/sdk';
import { useAutomationRules } from './useAutomationRules';

/**
 * ADR-0145 §4: what «Formulario» needs to say about asking by e-mail: whether the product receives e-mail (its own mailbox, or the default one for who may see it, was
 * connected, also when Google revoked it since) and its automation rules. Either one that cannot be read leaves the page without those lines, never without its form.
 */
export function useEmailFieldRules(productId: Ref<string | undefined>, active: Ref<boolean>): { readonly receivesEmail: Ref<boolean>; readonly rules: Ref<readonly AutomationRule[] | undefined> } {
  const api = useApi();
  const receivesEmail = ref(false);
  let generation = 0;
  watch(
    [productId, active],
    async ([id, on]) => {
      const mine = ++generation;
      receivesEmail.value = false;
      if (id === undefined || !on) return;
      try {
        const { items } = await api<MailboxList>('/api/mailboxes');
        if (mine === generation) receivesEmail.value = items.some((mailbox) => (mailbox.productId === id || mailbox.isDefault) && mailbox.status !== 'NOT_CONNECTED');
      } catch {
        if (mine === generation) receivesEmail.value = false;
      }
    },
    { immediate: true },
  );
  const { items, status } = useAutomationRules(productId, receivesEmail);
  return { receivesEmail, rules: computed(() => (status.value === 'ready' ? items.value : undefined)) };
}
