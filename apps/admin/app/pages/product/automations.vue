<script setup lang="ts">
import { computed } from 'vue';
import AutomationsPanel from '../../components/config/AutomationsPanel.vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import { useAutomationRules } from '../../composables/useAutomationRules';
import { useSuggestedRule } from '../../composables/useSuggestedRule';
import { createLookup, EMPTY_DIRECTORY } from '../../utils/directory';

// ADR-0085 §7, §10: the product's automation rules, for its PRODUCT_ADMIN.
const { t } = useI18n();
const { productId, productName, meId, directory, state: baseState, code: baseCode, retry } = useConfigScreen();
const lookup = computed(() => createLookup(directory.value ?? EMPTY_DIRECTORY));
const entitled = computed(() => baseState.value === 'ready');
const rules = useAutomationRules(productId, entitled);
// ADR-0145 §4: «Formulario» may ask to open the editor on a suggested rule; the list waits for it, so it never shows and then goes.
const { opening, settled } = useSuggestedRule(productId, computed(() => (rules.status.value === 'ready' ? rules.items.value : undefined)));

const state = computed(() => {
  if (baseState.value !== 'ready') return baseState.value;
  if (rules.status.value === 'error') return 'error';
  if (rules.status.value !== 'ready' || !settled.value) return 'loading';
  return 'ready';
});
const code = computed(() => baseCode.value ?? (rules.status.value === 'error' ? rules.code.value : undefined));
/** Mount the list only with a non-empty product id (useConfigScreen never uses `ready` without `hasProduct`). */
const panelProductId = computed((): string | undefined => {
  if (state.value !== 'ready') return undefined;
  const id = productId.value;
  return id !== undefined && id !== '' ? id : undefined;
});
const retryAll = async (): Promise<void> => {
  await retry();
  await rules.refresh();
};
useHead({ title: () => t('config.automations.title') });
</script>

<template>
  <ConfigPage
    section="tickets"
    :title="t('config.automations.title')"
    :description="t('config.automations.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retryAll"
  >
    <AutomationsPanel
      v-if="panelProductId !== undefined"
      :product-id="panelProductId"
      :lookup="lookup"
      :rules="rules.items.value"
      :actions="rules.actions"
      :me-id="meId"
      :opening="opening"
    />
  </ConfigPage>
</template>
