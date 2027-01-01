<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { MAX_FILTER_VALUES } from '../../../utils/report-draft';
import type { DraftChoice } from '../../../utils/report-draft';
import UiButton from '../../ui/UiButton.vue';
import UiCheckbox from '../../ui/UiCheckbox.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiInput from '../../ui/UiInput.vue';

/** What may be chosen from a list, as checkboxes in a list of its own height, with a search when there are many: the values that one filter of a card lets through (ADR-0192 §3), which goes with `drop`, or the products of a dashboard (§8), which stay (`kept`). */
const props = defineProps<{ name: string; choices: readonly DraftChoice[]; modelValue: readonly string[]; error?: string | undefined; hint?: string | undefined; kept?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [values: string[]]; drop: [] }>();
const { t } = useI18n();

const about = useId();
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
    class="checklist"
    data-part="checklist"
    :aria-describedby="hint || error ? about : undefined"
  >
    <legend class="sr-only">
      {{ name }}
    </legend>
    <div class="checklist__head">
      <span
        class="checklist__name"
        aria-hidden="true"
      >{{ name }}<template v-if="modelValue.length > 0"> ({{ modelValue.length }})</template></span>
      <UiButton
        v-if="!kept"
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
    <div class="checklist__values">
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
        class="checklist__none"
      >
        {{ t('analytics.dashboards.editor.notFound') }}
      </p>
    </div>
    <div
      v-if="hint || error"
      :id="about"
    >
      <p
        v-if="error"
        class="checklist__error"
        role="alert"
      >
        {{ error }}
      </p>
      <p
        v-else
        class="checklist__hint"
      >
        {{ hint }}
      </p>
    </div>
  </fieldset>
</template>

<style scoped>
.checklist {
  display: grid;
  gap: var(--space-2);
  min-inline-size: 0;
  margin: 0;
  padding: var(--space-2) var(--space-3) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.checklist__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.checklist__name {
  font-size: var(--text-sm);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.checklist__values {
  display: grid;
  max-block-size: 12rem;
  overflow-y: auto;
}

.checklist__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.checklist__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.checklist__none {
  margin: 0;
  padding-block: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
