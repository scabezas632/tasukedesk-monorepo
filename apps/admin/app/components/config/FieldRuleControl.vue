<script setup lang="ts">
import { computed, useId } from 'vue';
import type { CustomFieldRule, ResolvedCustomField } from '@tasuke/sdk';
import { FIELD_RULES } from '../../utils/custom-fields';
import UiButton from '../ui/UiButton.vue';

/**
 * ADR-0118 §4, §9 and ADR-0152 §2: the rule of one field for the topic in view, a segmented control of three radios (Oculto, Opcional, Obligatorio) and, under it, where the rule
 * comes from (this topic, an ancestor, or the field's default) with a marker that is not only a colour (a filled dot, a ring, a grey dot) and «Volver a heredar» when the topic
 * fixes its own. The sentence of the rule in force is not shown: it describes the group for screen readers. `locked` is the base form, where the default rule is shown and not changed.
 * The rule shown is the topic's before any condition: a condition only raises it (said apart by the caller).
 */
const props = defineProps<{ fieldLabel: string; topicName: string; rule: CustomFieldRule; source: ResolvedCustomField['ruleSource']; sourceTopicName?: string; busy?: boolean; locked?: boolean }>();
const emit = defineEmits<{ set: [rule: CustomFieldRule]; inherit: [] }>();
const { t } = useI18n();
const name = `rule-${useId()}`;
const sentenceId = `${name}-sentence`;

const sourceText = computed(() => {
  if (props.source === 'TOPIC') return t('config.formFields.ruleSource.TOPIC');
  if (props.source === 'INHERITED') return t('config.formFields.ruleSource.INHERITED', { topic: props.sourceTopicName ?? '—' });
  return t('config.formFields.ruleSource.DEFAULT');
});
const marker = computed(() => ({ TOPIC: 'own', INHERITED: 'inherited', DEFAULT: 'default' })[props.source]);
</script>

<template>
  <fieldset
    class="rule"
    :class="{ 'rule--locked': locked }"
    data-part="field-rule"
    :data-source="source"
    :aria-describedby="sentenceId"
    :disabled="busy || locked"
  >
    <legend class="sr-only">
      {{ t('config.formFields.ruleOf', { field: fieldLabel, topic: topicName }) }}
    </legend>
    <span
      :id="sentenceId"
      class="sr-only"
      data-part="rule-sentence"
    >{{ t(`config.formFields.rules.${rule}.sentence`) }}</span>
    <div class="rule__choices">
      <label
        v-for="choice in FIELD_RULES"
        :key="choice"
        class="rule__choice"
      >
        <input
          type="radio"
          class="rule__radio"
          :name="name"
          :value="choice"
          :checked="rule === choice"
          :data-rule="choice"
          @change="emit('set', choice)"
        >
        <span class="rule__label">{{ t(`config.formFields.rules.${choice}.name`) }}</span>
      </label>
    </div>
    <p class="rule__source">
      <span
        class="rule__marker"
        :class="`rule__marker--${marker}`"
        :data-marker="marker"
        data-part="rule-marker"
        aria-hidden="true"
      />
      <span data-part="rule-source">{{ sourceText }}</span>
      <UiButton
        v-if="source === 'TOPIC'"
        variant="link"
        data-part="inherit"
        @click="emit('inherit')"
      >
        {{ t('config.formFields.inherit') }}
      </UiButton>
    </p>
  </fieldset>
</template>

<style scoped>
.rule {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

/* One segmented control: three radios side by side in one edge. The radio itself is hidden from sight and stays the control (arrows move it, a screen reader reads a radio);
   the chosen segment is on the selected wash with a heavier word and the focused one has the ring: never colour alone. */
.rule__choices {
  display: flex;
  gap: 2px;
  padding: 2px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.rule__choice {
  position: relative;
  flex: 1 1 0;
  display: flex;
}

.rule__radio {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.rule__label {
  flex: 1;
  display: grid;
  place-items: center;
  min-height: calc(var(--control-height) - 8px);
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  white-space: nowrap;
  border-radius: calc(var(--radius-md) - 2px);
}

.rule__radio:hover:not(:disabled) + .rule__label {
  background: var(--color-surface-sunken);
}

.rule__radio:checked + .rule__label {
  font-weight: 700;
  background: var(--color-selected);
}

.rule__radio:focus-visible + .rule__label {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}

.rule__radio:disabled {
  cursor: not-allowed;
}

.rule__radio:disabled + .rule__label {
  color: var(--color-ink-muted);
}

/* The base form: the default rule is shown, not chosen here (it changes when the field is edited). */
.rule--locked .rule__choices {
  background: var(--color-surface-sunken);
  border-style: dashed;
}

.rule--locked .rule__radio:checked + .rule__label {
  background: var(--color-surface);
}

.rule__source {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

/* The marker: a filled dot is an own rule, a ring an inherited one, a grey dot the default. The words beside it say the same. */
.rule__marker {
  flex: none;
  box-sizing: border-box;
  width: 0.625rem;
  height: 0.625rem;
  border-radius: 50%;
}

.rule__marker--own {
  background: var(--color-action);
}

.rule__marker--inherited {
  border: 2px solid var(--color-action-text);
}

.rule__marker--default {
  background: var(--color-line-strong);
}
</style>
