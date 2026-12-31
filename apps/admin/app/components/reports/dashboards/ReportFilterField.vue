<script setup lang="ts">
import { computed, ref } from 'vue';
import { MAX_FILTER_VALUES } from '../../../utils/report-draft';
import type { DraftChoice } from '../../../utils/report-draft';
import UiButton from '../../ui/UiButton.vue';
import UiCheckbox from '../../ui/UiCheckbox.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiInput from '../../ui/UiInput.vue';

/** One filter of a card (ADR-0192 §3): the values it lets through, as checkboxes in a list of its own height, with a search when there are many (the companies, the topics). */
const props = defineProps<{ name: string; choices: readonly DraftChoice[]; modelValue: readonly string[]; error?: string | undefined }>();
const emit = defineEmits<{ 'update:modelValue': [values: string[]]; drop: [] }>();
const { t } = useI18n();

const SEARCH_FROM = 10;
const search = ref('');
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const chosen = computed(() => new Set(props.modelValue));
const full = computed(() => props.modelValue.length >= MAX_FILTER_VALUES);
const shown = computed(() => {
  const wanted = plain(search.value.trim());
  return wanted === '' ? props.choices : props.choices.filter(({ label }) => plain(label).includes(wanted));
});
const set = (value: string, on: boolean): void => emit('update:modelValue', on ? [...props.modelValue, value] : props.modelValue.filter((one) => one !== value));
</script>

<template>
  <fieldset
    class="filter"
    data-part="card-filter"
  >
    <legend class="sr-only">
      {{ name }}
    </legend>
    <div class="filter__head">
      <span
        class="filter__name"
        aria-hidden="true"
      >{{ name }}<template v-if="modelValue.length > 0"> ({{ modelValue.length }})</template></span>
      <UiButton
        variant="icon"
        :aria-label="t('analytics.dashboards.editor.dropFilter', { name })"
        data-part="filter-drop"
        @click="emit('drop')"
      >
        <UiIcon name="x" />
      </UiButton>
    </div>
    <UiInput
      v-if="choices.length > SEARCH_FROM"
      v-model="search"
      type="search"
      hide-label
      :label="t('analytics.dashboards.editor.find', { name })"
      :control-attrs="{ placeholder: t('analytics.dashboards.editor.find', { name }) }"
    />
    <div class="filter__values">
      <UiCheckbox
        v-for="choice in shown"
        :key="choice.value"
        :label="choice.label"
        :value="choice.value"
        :model-value="chosen.has(choice.value)"
        :disabled="full && !chosen.has(choice.value)"
        @update:model-value="set(choice.value, $event)"
      />
      <p
        v-if="shown.length === 0"
        class="filter__none"
      >
        {{ t('analytics.dashboards.editor.notFound') }}
      </p>
    </div>
    <p
      v-if="error"
      class="field__error"
      role="alert"
    >
      {{ error }}
    </p>
  </fieldset>
</template>

<style scoped>
.filter {
  display: grid;
  gap: var(--space-2);
  min-inline-size: 0;
  margin: 0;
  padding: var(--space-2) var(--space-3) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.filter__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.filter__name {
  font-size: var(--text-sm);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.filter__values {
  display: grid;
  max-block-size: 12rem;
  overflow-y: auto;
}

.filter__none {
  margin: 0;
  padding-block: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
