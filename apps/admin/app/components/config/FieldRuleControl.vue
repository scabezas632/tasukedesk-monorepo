<script setup lang="ts">
import { computed, useId } from 'vue';
import type { CustomFieldRule, ResolvedCustomField } from '@tasuke/sdk';
import { FIELD_RULES } from '../../utils/custom-fields';
import UiButton from '../ui/UiButton.vue';

/**
 * ADR-0118 §4, §9: the rule of one field for the topic in view, a group of three choices (Oculto, Opcional, Obligatorio) with where the rule comes from (this topic,
 * inherited from an ancestor, or the field's default) and «Volver a heredar» when the topic fixes its own. Under it, the sentence of the rule in force, tied to the group
 * for screen readers. The rule shown is the topic's before any condition: a condition only raises it (said apart by the caller).
 */
const props = defineProps<{ fieldLabel: string; topicName: string; resolved: ResolvedCustomField; sourceTopicName?: string; busy?: boolean }>();
const emit = defineEmits<{ set: [rule: CustomFieldRule]; inherit: [] }>();
const { t } = useI18n();
const name = `rule-${useId()}`;
const sentenceId = `${name}-sentence`;

const source = computed(() => {
  if (props.resolved.ruleSource === 'TOPIC') return t('config.formFields.ruleSource.TOPIC');
  if (props.resolved.ruleSource === 'INHERITED') return t('config.formFields.ruleSource.INHERITED', { topic: props.sourceTopicName ?? '—' });
  return t('config.formFields.ruleSource.DEFAULT');
});
/** The rule the topic gives: the caller resolves it without test values, so no condition has raised it. */
const base = computed<CustomFieldRule>(() => props.resolved.rule);
</script>

<template>
  <fieldset
    class="rule"
    data-part="field-rule"
    :data-source="resolved.ruleSource"
    :aria-describedby="sentenceId"
    :disabled="busy"
  >
    <legend class="sr-only">
      {{ t('config.formFields.ruleOf', { field: fieldLabel, topic: topicName }) }}
    </legend>
    <div class="rule__choices">
      <label
        v-for="rule in FIELD_RULES"
        :key="rule"
        class="rule__choice"
        :class="{ 'rule__choice--on': base === rule }"
      >
        <input
          type="radio"
          class="rule__radio"
          :name="name"
          :value="rule"
          :checked="base === rule"
          :data-rule="rule"
          @change="emit('set', rule)"
        >
        <span>{{ t(`config.formFields.rules.${rule}.name`) }}</span>
      </label>
    </div>
    <p
      :id="sentenceId"
      class="rule__sentence"
      data-part="rule-sentence"
    >
      {{ t(`config.formFields.rules.${base}.sentence`) }}
    </p>
    <p class="rule__source">
      <span data-part="rule-source">{{ source }}</span>
      <UiButton
        v-if="resolved.ruleSource === 'TOPIC'"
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

/* Three choices side by side, the chosen one on the selected wash with a heavier word: never colour alone. */
.rule__choices {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.rule__choice {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-height: var(--control-height);
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.rule__choice--on {
  font-weight: 700;
  background: var(--color-selected);
}

.rule__radio {
  margin: 0;
}

.rule__sentence,
.rule__source {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.rule__source {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
</style>
