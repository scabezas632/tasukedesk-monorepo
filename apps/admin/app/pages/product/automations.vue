<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import AutomationsPanel from '../../components/config/AutomationsPanel.vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../components/config/UnsavedChangesDialog.vue';
import { useAutomationRules } from '../../composables/useAutomationRules';
import { useSuggestedRule } from '../../composables/useSuggestedRule';
import { useUnsavedChanges } from '../../composables/useUnsavedChanges';
import { isNewRule, ruleInAddress, ruleOfHistory, withRule } from '../../utils/automation-address';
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

/** The rule being edited, or the one whose history is read, is in the address, so it can be linked and the browser's back returns to the list. */
const route = useRoute();
const router = useRouter();
const opened = computed(() => ruleInAddress(route.query));
/** Over the list, the screen is the one of a rule: it says which, and the line about the list goes. A rule that is gone leaves the list. */
const title = computed(() => {
  if (isNewRule(opened.value)) return t('config.automations.add');
  const past = rules.items.value.find((rule) => rule.id === ruleOfHistory(opened.value));
  if (past !== undefined) return t('config.automations.runs.title', { name: past.name });
  return rules.items.value.some((rule) => rule.id === opened.value) ? t('config.automations.editTitle') : t('config.automations.title');
});
const onList = computed(() => title.value === t('config.automations.title'));
const listAddress = () => ({ path: route.path, query: withRule(route.query, undefined) });
const dirty = ref(false);
const { asking, stay, leave } = useUnsavedChanges(dirty, (to, from) => ruleInAddress(to.query) !== ruleInAddress(from.query));
function open(rule: string | undefined): void {
  if (rule !== undefined) void router.push({ path: route.path, query: withRule(route.query, rule) });
  // Opened from the list: going back keeps the list once in the history, where replacing the address would leave it twice in a row.
  else if (router.options.history.state.back === router.resolve(listAddress()).fullPath) router.back();
  else void router.replace(listAddress());
}
// A rule belongs to its product: with another one in use the address names nothing. The form went with the old product, so there is nothing left to ask about.
watch(productId, (_now, before) => {
  if (before === undefined || opened.value === undefined) return;
  dirty.value = false;
  void router.replace(listAddress());
});
useHead({ title: () => t('config.automations.title') });
</script>

<template>
  <ConfigPage
    section="tickets"
    :title="title"
    :description="onList ? t('config.automations.description') : undefined"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retryAll"
  >
    <AutomationsPanel
      v-if="panelProductId !== undefined"
      :product-id="panelProductId"
      :product-name="productName"
      :lookup="lookup"
      :rules="rules.items.value"
      :actions="rules.actions"
      :me-id="meId"
      :opening="opening"
      :opened="opened"
      @update:opened="open"
      @update:dirty="(unsaved) => (dirty = unsaved)"
    />
    <UnsavedChangesDialog
      :open="asking"
      @stay="stay"
      @leave="leave"
    />
  </ConfigPage>
</template>
