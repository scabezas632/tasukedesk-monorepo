<script setup lang="ts" generic="T extends string">
import { useId } from 'vue';

/**
 * DESIGN.md, «Option card with preview»: the options of a VISUAL preference (how dense the inbox is, how it is laid out) as cards that show what each one looks like. A real
 * fieldset with its legend and one real radio per card, inside the card's label, so the keyboard and a screen reader meet a plain radio group (arrows move the choice). The
 * preview is drawn by the caller in the `preview` slot, from the panel's real pieces at their real scale, and is hidden from assistive technology: the label and the hint say it.
 * Never for a choice that is not visual: that is a `UiSelect`, except a short list where each choice needs its own line to be understood (`stacked`, one card under another,
 * with no preview): there an icon can lead its words in the `lead` slot, hidden from assistive technology too.
 */
defineProps<{ legend: string; name: string; modelValue: T; options: ReadonlyArray<{ readonly value: T; readonly label: string; readonly hint: string }>; stacked?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: T] }>();
const id = useId();
</script>

<template>
  <fieldset
    class="options"
    :class="{ 'options--stacked': stacked }"
  >
    <legend class="options__legend">
      {{ legend }}
    </legend>
    <div class="options__cards">
      <label
        v-for="option in options"
        :key="option.value"
        class="option"
        data-part="option-card"
        :data-selected="option.value === modelValue ? 'true' : 'false'"
      >
        <span class="option__head">
          <input
            type="radio"
            :name="name"
            :value="option.value"
            :checked="option.value === modelValue"
            :aria-describedby="`${id}-${option.value}`"
            @change="emit('update:modelValue', option.value)"
          >
          <span
            v-if="$slots.lead"
            class="option__lead"
            data-part="option-lead"
            aria-hidden="true"
          >
            <slot
              name="lead"
              :option="option"
            />
          </span>
          <span class="option__words">
            <span class="option__label">{{ option.label }}</span>
            <span
              :id="`${id}-${option.value}`"
              class="option__hint"
            >{{ option.hint }}</span>
          </span>
        </span>
        <span
          v-if="$slots.preview"
          class="option__preview"
          data-part="option-preview"
          aria-hidden="true"
        >
          <slot
            name="preview"
            :option="option"
          />
        </span>
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
.options {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.options__legend {
  padding: 0;
  margin-bottom: var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
}

.options__cards {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
}

/* A card is a control, so it stays flat (the Flat Row Rule): its edge says it can be chosen, the 2 px edge which one is. */
.option {
  display: flex;
  flex: 1 1 18rem;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: background-color var(--motion-quick);
}

.option:hover {
  background: var(--color-surface-sunken);
}

.option[data-selected='true'] {
  padding: calc(var(--space-3) - 1px);
  border: 2px solid var(--color-action-text);
}

/* The ring of the card, not of the radio: the whole card is what the keyboard is on. */
.option:has(input:focus-visible) {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}

.option input:focus-visible {
  outline: none;
}

.option__head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.option__head input {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  margin: 0;
}

.option__words {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.option__label {
  font-weight: 700;
}

.option__lead {
  display: inline-flex;
  flex: none;
  color: var(--color-action-text);
}

.options--stacked .options__legend {
  margin-bottom: var(--space-2);
}

.options--stacked .options__cards {
  flex-direction: column;
  gap: var(--space-2);
}

.options--stacked .option {
  flex: none;
  justify-content: center;
  min-height: 3.5rem;
}

.option__hint {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.option__preview {
  display: block;
  overflow: hidden;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}
</style>
