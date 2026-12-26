<script setup lang="ts">
import { computed, useId } from 'vue';
import type { ComponentVisibility } from '@tasuke/sdk';
import { widgetChoices } from '../../utils/service-catalog';
import type { Audience, AudienceMode, CatalogWidget } from '../../utils/service-catalog';

/**
 * ADR-0173 §3: «who finds out when something here fails?», or the sentence that answers it when there is nothing to choose. `stored` is what an existing one has of its own.
 */
const props = defineProps<{ modelValue: Audience; mode: AudienceMode; widgets: readonly CatalogWidget[]; stored?: ComponentVisibility; error?: string }>();
const emit = defineEmits<{ 'update:modelValue': [audience: Audience] }>();
const { t } = useI18n();
const id = useId();
const choices = computed(() => widgetChoices(props.widgets, props.stored, props.modelValue.selected));
const sentence = computed(() => (props.mode === 'SINGLE' ? t('shirase.components.audience.single', { widget: t('shirase.components.widget', { name: props.widgets[0]?.name ?? '' }) }) : t('shirase.components.audience.none')));
const choose = (choice: 'SOME' | 'ALL'): void => emit('update:modelValue', { ...props.modelValue, choice });
const tick = (key: string, on: boolean): void => emit('update:modelValue', { ...props.modelValue, selected: on ? [...props.modelValue.selected, key] : props.modelValue.selected.filter((other) => other !== key) });
</script>

<template>
  <fieldset
    v-if="mode === 'ASK'"
    class="audience"
    :aria-describedby="error ? `${id}-error` : undefined"
  >
    <legend>{{ t('shirase.components.audience.question') }}</legend>
    <label class="audience__option">
      <input
        type="radio"
        :name="id"
        value="SOME"
        :checked="modelValue.choice === 'SOME'"
        @change="choose('SOME')"
      >
      <span>{{ t('shirase.components.audience.some') }}</span>
    </label>
    <div
      v-if="modelValue.choice === 'SOME'"
      class="audience__widgets"
    >
      <label
        v-for="widget in choices"
        :key="widget.key"
        class="audience__option"
        data-part="widget"
      >
        <input
          type="checkbox"
          :checked="modelValue.selected.includes(widget.key)"
          @change="tick(widget.key, ($event.target as HTMLInputElement).checked)"
        >
        <span class="audience__words">
          <span>{{ widget.name === undefined ? t('shirase.components.unavailable') : t('shirase.components.widget', { name: widget.name }) }}</span>
          <span
            v-if="widget.products.length > 0"
            class="audience__note"
          >{{ widget.products.join(', ') }}</span>
        </span>
      </label>
    </div>
    <label class="audience__option">
      <input
        type="radio"
        :name="id"
        value="ALL"
        :checked="modelValue.choice === 'ALL'"
        @change="choose('ALL')"
      >
      <span class="audience__words">
        <span>{{ t('shirase.components.audience.all') }}</span>
        <span class="audience__note">{{ t('shirase.components.audience.allNote') }}</span>
      </span>
    </label>
    <p
      v-if="error"
      :id="`${id}-error`"
      class="field__error"
      data-part="audience-error"
    >
      {{ error }}
    </p>
  </fieldset>
  <p
    v-else
    data-part="audience-sentence"
  >
    {{ sentence }}
  </p>
</template>

<style scoped>
.audience {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.audience legend {
  padding: 0;
  font-size: var(--text-sm);
  font-weight: 700;
}

.audience__option {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-height: var(--tap);
  padding-block: var(--space-2);
  cursor: pointer;
}

.audience__option input {
  flex: none;
  width: 1.125rem;
  height: 1.125rem;
  accent-color: var(--color-action);
}

.audience__widgets {
  display: grid;
  padding-inline-start: var(--space-6);
}

.audience__words {
  display: grid;
  min-width: 0;
  overflow-wrap: anywhere;
}

.audience__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
