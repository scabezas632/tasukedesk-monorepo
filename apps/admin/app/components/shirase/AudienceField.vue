<script setup lang="ts">
import { computed } from 'vue';
import type { ComponentVisibility } from '@tasuke/sdk';
import ChoiceField from './ChoiceField.vue';
import { widgetChoices } from '../../utils/service-catalog';
import type { Audience, AudienceMode, CatalogWidget } from '../../utils/service-catalog';

/**
 * ADR-0173 §3: «who finds out when something here fails?», or the sentence that answers it when there is nothing to choose. `stored` is what an existing one has of its own.
 */
const props = defineProps<{ modelValue: Audience; mode: AudienceMode; widgets: readonly CatalogWidget[]; stored?: ComponentVisibility; error?: string }>();
const emit = defineEmits<{ 'update:modelValue': [audience: Audience] }>();
const { t } = useI18n();
const options = computed(() => [
  { value: 'SOME', label: t('shirase.components.audience.some') },
  { value: 'ALL', label: t('shirase.components.audience.all'), note: t('shirase.components.audience.allNote') },
]);
const choices = computed(() => widgetChoices(props.widgets, props.stored, props.modelValue.selected));
const sentence = computed(() => (props.mode === 'SINGLE' ? t('shirase.components.audience.single', { widget: t('shirase.components.widget', { name: props.widgets[0]?.name ?? '' }) }) : t('shirase.components.audience.none')));
const choose = (choice: string): void => emit('update:modelValue', { ...props.modelValue, choice: choice === 'ALL' ? 'ALL' : 'SOME' });
const tick = (key: string, on: boolean): void => emit('update:modelValue', { ...props.modelValue, selected: on ? [...props.modelValue.selected, key] : props.modelValue.selected.filter((other) => other !== key) });
</script>

<template>
  <ChoiceField
    v-if="mode === 'ASK'"
    :legend="t('shirase.components.audience.question')"
    :options="options"
    :model-value="modelValue.choice ?? ''"
    :error="error"
    @update:model-value="choose"
  >
    <template #SOME>
      <label
        v-for="widget in choices"
        :key="widget.key"
        class="widget"
        data-part="widget"
      >
        <input
          type="checkbox"
          :checked="modelValue.selected.includes(widget.key)"
          @change="tick(widget.key, ($event.target as HTMLInputElement).checked)"
        >
        <span class="widget__words">
          <span>{{ widget.name === undefined ? t('shirase.components.unavailable') : t('shirase.components.widget', { name: widget.name }) }}</span>
          <span
            v-if="widget.products.length > 0"
            class="widget__products"
          >{{ widget.products.join(', ') }}</span>
        </span>
      </label>
    </template>
  </ChoiceField>
  <p
    v-else
    data-part="audience-sentence"
  >
    {{ sentence }}
  </p>
</template>

<style scoped>
.widget {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-height: var(--tap);
  padding-block: var(--space-2);
  cursor: pointer;
}

.widget input {
  flex: none;
  width: 1.125rem;
  height: 1.125rem;
  margin: 0.1875rem 0 0;
  accent-color: var(--color-action);
}

.widget__words {
  display: grid;
  min-width: 0;
  overflow-wrap: anywhere;
}

.widget__products {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
