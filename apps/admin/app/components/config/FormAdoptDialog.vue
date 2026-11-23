<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { CustomFieldCatalog, OrganizationCustomFieldCatalog } from '@tasuke/sdk';
import { FIELD_RULES, fieldSentenceKeys } from '../../utils/custom-fields';
import type { FieldRule } from '../../utils/custom-fields';
import { adoptableFields } from '../../utils/organization-fields';
import UiSelect from '../ui/UiSelect.vue';
import ConfigDialog from './ConfigDialog.vue';

/**
 * ADR-0120 §2: «Agregar un campo de la organización». The active fields of the organization the product has no entry for, each said by its name, key and what the
 * customer does with it; one whose key a field of the product already has cannot be chosen, and says why. The administrator picks one and its rule when no topic
 * says otherwise (a context field has none); the parent sends the adoption.
 */
const props = withDefaults(defineProps<{ open: boolean; organization: OrganizationCustomFieldCatalog; catalog: CustomFieldCatalog; busy?: boolean; error?: string }>(), { busy: false, error: undefined });
const emit = defineEmits<{ submit: [choice: { fieldId: string; defaultRule?: FieldRule }]; close: [] }>();
const { t } = useI18n();
const ruleHintId = useId();

const choices = computed(() => adoptableFields(props.organization, props.catalog));
const chosen = ref<string>();
const rule = ref<FieldRule>('OPTIONAL');
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    chosen.value = undefined;
    rule.value = 'OPTIONAL';
  },
);
const chosenField = computed(() => choices.value.find((choice) => choice.field.id === chosen.value)?.field);
const setRule = (value: string): void => {
  rule.value = FIELD_RULES.find((known) => known === value) ?? 'OPTIONAL';
};
const ruleOptions = computed(() => FIELD_RULES.map((value) => ({ value, label: t(`config.formFields.rules.${value}.name`) })));

function submit(): void {
  const field = chosenField.value;
  if (field === undefined) return;
  emit('submit', field.fill === 'CONTEXT' ? { fieldId: field.id } : { fieldId: field.id, defaultRule: rule.value });
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('config.formFields.organization.addTitle')"
    :submit-label="t('common.add')"
    :busy="busy"
    :disabled="chosenField === undefined"
    :error="error"
    @submit="submit"
    @close="emit('close')"
  >
    <p class="adopt__hint">
      {{ t('config.formFields.organization.addHint') }}
    </p>
    <p
      v-if="choices.length === 0"
      class="adopt__hint"
      data-part="organization-none"
    >
      {{ t('config.formFields.organization.addNone') }}
    </p>
    <fieldset
      v-else
      class="adopt__choices"
    >
      <legend class="adopt__legend">
        {{ t('config.formFields.organization.choose') }}
      </legend>
      <label
        v-for="choice in choices"
        :key="choice.field.id"
        class="adopt__choice"
        data-part="organization-choice"
      >
        <input
          v-model="chosen"
          type="radio"
          name="organization-field"
          :value="choice.field.id"
          :disabled="choice.keyTaken || undefined"
        >
        <span class="adopt__about">
          <span
            class="adopt__name"
            data-part="choice-name"
          >{{ choice.field.label }}</span>
          <code class="adopt__key">{{ choice.field.key }}</code>
          <span class="adopt__sentence">{{ fieldSentenceKeys(choice.field).map((key) => t(key)).join(' ') }}</span>
          <span
            v-if="choice.keyTaken"
            class="adopt__taken"
            data-part="choice-taken"
          >{{ t('config.formFields.organization.keyTaken', { key: choice.field.key }) }}</span>
        </span>
      </label>
    </fieldset>
    <div
      v-if="chosenField !== undefined && chosenField.fill !== 'CONTEXT'"
      class="adopt__rule"
    >
      <UiSelect
        :model-value="rule"
        :label="t('config.formFields.defaultRule')"
        :options="ruleOptions"
        :described-by="ruleHintId"
        data-part="field-default-rule"
        @update:model-value="setRule"
      />
      <p
        :id="ruleHintId"
        class="adopt__hint"
      >
        {{ t(`config.formFields.rules.${rule}.sentence`) }} {{ t('config.formFields.defaultRuleHint') }}
      </p>
    </div>
  </ConfigDialog>
</template>

<style scoped>
.adopt__hint {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.adopt__choices {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.adopt__legend {
  padding: 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

.adopt__choice {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
}

.adopt__about,
.adopt__rule {
  display: grid;
  gap: var(--space-1);
}

.adopt__name {
  font-weight: 600;
}

.adopt__key {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.adopt__sentence,
.adopt__taken {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
