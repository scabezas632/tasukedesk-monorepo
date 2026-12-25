<script setup lang="ts">
import type { KnowledgeSettings } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemMessageKey } from '../../utils/problem';
import UiNotice from '../ui/UiNotice.vue';
import UiSwitch from '../ui/UiSwitch.vue';

/**
 * ADR-0170 §4, «Sugerir artículos en el widget» (presentational): off by default in every product. `settings` is what is saved: the switch shows it, and a change is sent through
 * `submit` (the API decides who may: the product's administrator) and read again by the page. A refusal is said under the switch. `saving`: a change of the settings is on its way, this
 * one or another.
 */
const props = defineProps<{ productId: string; productName: string; settings: KnowledgeSettings; saving: boolean; submit: SubmitAction }>();
const { t, te } = useI18n();
const action = useDialogAction(props.submit);

const change = (value: boolean): void => {
  void action.run({ kind: 'dojo.suggestions', productId: props.productId, settings: { ...props.settings, suggestsArticles: value } });
};
</script>

<template>
  <section
    class="suggestions cfg-card"
    aria-labelledby="article-suggestions-title"
    data-part="article-suggestions"
  >
    <h2
      id="article-suggestions-title"
      class="suggestions__title"
    >
      {{ t('dojo.settings.suggestions.title') }}
    </h2>
    <UiSwitch
      :model-value="settings.suggestsArticles"
      :label="t('dojo.settings.suggestions.label')"
      :hint="t('dojo.settings.suggestions.hint', { product: productName })"
      :disabled="saving"
      @update:model-value="change"
    />
    <UiNotice
      v-if="action.error.value"
      tone="error"
      compact
      data-part="article-suggestions-error"
    >
      {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
    </UiNotice>
  </section>
</template>

<style scoped>
.suggestions {
  display: grid;
  gap: var(--space-3);
}

.suggestions__title {
  margin: 0;
  font-size: var(--text-lg);
}
</style>
