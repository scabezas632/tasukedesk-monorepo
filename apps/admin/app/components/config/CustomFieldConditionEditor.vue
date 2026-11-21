<script setup lang="ts">
import { computed } from 'vue';
import type { CustomField, CustomFieldCondition } from '@tasuke/sdk';
import { conditionChoices } from '../../utils/form-rules';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0118 §5: the one condition of a field, «if this other field is one of these values, this one becomes optional or required». It only raises the rule the topic gives,
 * and its controller is a list of fixed options or a checkbox. Without controllers to offer it says so. `problem` is the words of what is wrong with it, from the dialog.
 */
const props = defineProps<{ modelValue: CustomFieldCondition | null; controllers: readonly CustomField[]; problem?: string }>();
const emit = defineEmits<{ 'update:modelValue': [condition: CustomFieldCondition | null] }>();
const { t } = useI18n();

const controller = computed(() => props.controllers.find((field) => field.id === props.modelValue?.fieldId));
const choices = computed(() => (controller.value === undefined ? [] : conditionChoices(controller.value, { ticked: t('config.formFields.condition.ticked'), notTicked: t('config.formFields.condition.notTicked') })));
const controllerOptions = computed(() => props.controllers.map((field) => ({ value: field.id, label: field.label })));
const raiseOptions = computed(() => (['OPTIONAL', 'REQUIRED'] as const).map((rule) => ({ value: rule, label: t(`config.formFields.rules.${rule}.name`) })));

function toggle(on: boolean): void {
  const first = props.controllers[0];
  emit('update:modelValue', on && first !== undefined ? { fieldId: first.id, values: [], raiseTo: 'REQUIRED' } : null);
}
function setController(fieldId: string): void {
  if (props.modelValue === null) return;
  emit('update:modelValue', { ...props.modelValue, fieldId, values: [] });
}
function setValue(value: string, on: boolean): void {
  if (props.modelValue === null) return;
  const values = on ? [...new Set([...props.modelValue.values, value])] : props.modelValue.values.filter((candidate) => candidate !== value);
  emit('update:modelValue', { ...props.modelValue, values });
}
function setRaise(raiseTo: string): void {
  if (props.modelValue === null) return;
  emit('update:modelValue', { ...props.modelValue, raiseTo: raiseTo === 'OPTIONAL' ? 'OPTIONAL' : 'REQUIRED' });
}
</script>

<template>
  <fieldset
    class="condition"
    data-part="condition"
  >
    <legend class="condition__legend">
      {{ t('config.formFields.condition.title') }}
    </legend>
    <p class="condition__hint">
      {{ t('config.formFields.condition.hint') }}
    </p>
    <p
      v-if="controllers.length === 0"
      class="condition__hint"
      data-part="no-controllers"
    >
      {{ t('config.formFields.condition.none') }}
    </p>
    <template v-else>
      <UiCheckbox
        :model-value="modelValue !== null"
        :label="t('config.formFields.condition.use')"
        data-part="condition-on"
        @update:model-value="toggle"
      />
      <template v-if="modelValue !== null">
        <UiSelect
          :model-value="modelValue.fieldId"
          :label="t('config.formFields.condition.controller')"
          :options="controllerOptions"
          data-part="condition-controller"
          @update:model-value="setController"
        />
        <fieldset
          class="condition__values"
          data-part="condition-values"
        >
          <legend class="condition__legend">
            {{ t(controller?.type === 'MULTI_SELECT' ? 'config.formFields.condition.valuesContains' : 'config.formFields.condition.values', { field: controller?.label ?? '' }) }}
          </legend>
          <UiCheckbox
            v-for="choice in choices"
            :key="choice.value"
            :model-value="modelValue.values.includes(choice.value)"
            :label="choice.label"
            :value="choice.value"
            @update:model-value="(on) => setValue(choice.value, on)"
          />
        </fieldset>
        <UiSelect
          :model-value="modelValue.raiseTo"
          :label="t('config.formFields.condition.raiseTo')"
          :options="raiseOptions"
          data-part="condition-raise"
          @update:model-value="setRaise"
        />
        <p class="condition__hint">
          {{ t('config.formFields.condition.onlyRaises') }}
        </p>
      </template>
    </template>
    <p
      v-if="problem"
      class="condition__problem"
      role="alert"
      data-part="condition-problem"
    >
      {{ problem }}
    </p>
  </fieldset>
</template>

<style scoped>
.condition,
.condition__values {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.condition__values {
  padding: var(--space-2) var(--space-3);
}

.condition__legend {
  padding: 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

.condition__hint {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.condition__problem {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  background: var(--color-error-bg);
  border: 2px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}
</style>
