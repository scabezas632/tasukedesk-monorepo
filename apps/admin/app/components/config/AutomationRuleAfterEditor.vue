<script setup lang="ts">
import { useId } from 'vue';

/** Whether a ticket goes on with the rules below once this one applied (ADR-0085 §4). `next`: the names of those rules. `byTime`: the rules by time are checked every hour, and stopping is for one check. */
defineProps<{ next: readonly string[]; byTime: boolean }>();
const stops = defineModel<boolean>({ required: true });
const { t } = useI18n();
const name = useId();
</script>

<template>
  <fieldset class="after">
    <legend class="sr-only">{{ t('config.automations.steps.afterTitle') }}</legend>
    <label class="after__option">
      <input
        v-model="stops"
        type="radio"
        :name="name"
        :value="false"
        data-part="after-goes-on"
      >
      <span>
        <strong>{{ t('config.automations.after.goOn') }}</strong>
        <span class="after__hint">{{ t('config.automations.after.goOnHint') }}</span>
      </span>
    </label>
    <label class="after__option">
      <input
        v-model="stops"
        type="radio"
        :name="name"
        :value="true"
        data-part="after-stops"
      >
      <span>
        <strong>{{ t('config.automations.after.stop') }}</strong>
        <span class="after__hint">{{ t(`config.automations.after.${byTime ? 'stopHintTime' : 'stopHint'}`) }}</span>
      </span>
    </label>
  </fieldset>
  <div
    class="after__rules"
    data-part="after-rules"
  >
    <strong>{{ t(`config.automations.after.${stops ? 'leftOut' : 'next'}`) }}</strong>
    <p>{{ next.length === 0 ? t('config.automations.after.none') : next.map((rule) => t('config.automations.stops.rule', { name: rule })).join(', ') }}</p>
  </div>
</template>

<style scoped>
.after {
  display: grid;
  gap: var(--space-3);
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.after__option {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  cursor: pointer;
}
.after__option:has(input:checked) {
  border-color: var(--color-action-text);
  box-shadow: inset 0 0 0 1px var(--color-action-text);
}
.after__option input {
  flex: none;
  inline-size: 1.25rem;
  block-size: 1.25rem;
  margin: 0;
  accent-color: var(--color-action);
}
.after__hint {
  display: block;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
.after__rules {
  padding: var(--space-3) var(--space-4);
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}
.after__rules p {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
