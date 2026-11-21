<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { CustomField, CustomFieldCatalog, Topic } from '@tasuke/sdk';
import { previewOf } from '../../utils/form-rules';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0118 §9: a live preview of the widget's form for the topic in view, worked out with the widget's own resolver. The administrator tries values (they are kept on
 * this page only and never sent), fields appear and become required as conditions are met, and the preview says whether the customer could send the form.
 */
const props = defineProps<{ catalog: CustomFieldCatalog; topics: readonly Topic[]; topicId: string | null; topicName: string }>();
const { t } = useI18n();
const headingId = useId();

/** The test values by key, as the widget sends them: text and dates as strings, a number as a number, a checkbox as a boolean. */
const values = ref<Record<string, string | number | boolean>>({});
const preview = computed(() => previewOf(props.catalog, props.topics, props.topicId, values.value));

const textOf = (field: CustomField): string => {
  const value = values.value[field.key];
  return value === undefined || typeof value === 'boolean' ? '' : String(value);
};
function setValue(field: CustomField, raw: string | boolean): void {
  const next = { ...values.value };
  if (raw === '') delete next[field.key];
  else if (field.type === 'NUMBER' && typeof raw === 'string') next[field.key] = Number(raw);
  else next[field.key] = raw;
  values.value = next;
}
const optionsOf = (field: CustomField) => field.options.map((option) => ({ value: option.value, label: option.label }));
const labelOf = (field: CustomField, required: boolean): string => (required ? t('config.formFields.preview.requiredLabel', { label: field.label }) : field.label);
const missingNames = computed(() => preview.value.missing.map((field) => `«${field.label}»`).join(', '));
</script>

<template>
  <section
    class="preview"
    data-part="form-preview"
    :aria-labelledby="headingId"
  >
    <h2
      :id="headingId"
      class="preview__title"
    >
      {{ t('config.formFields.preview.title') }}
    </h2>
    <p class="preview__hint">
      {{ t('config.formFields.preview.hint', { topic: topicName }) }}
    </p>
    <p
      v-if="preview.visible.length === 0"
      class="preview__hint"
      data-part="preview-empty"
    >
      {{ t('config.formFields.preview.empty') }}
    </p>
    <div
      v-for="{ field, rule } in preview.visible"
      :key="field.id"
      class="preview__field"
      data-part="preview-field"
      :data-key="field.key"
      :data-rule="rule.rule"
    >
      <UiCheckbox
        v-if="field.type === 'CHECKBOX'"
        :model-value="values[field.key] === true"
        :label="labelOf(field, rule.rule === 'REQUIRED')"
        @update:model-value="(on) => setValue(field, on)"
      />
      <UiSelect
        v-else-if="field.type === 'SELECT'"
        :model-value="textOf(field)"
        :label="labelOf(field, rule.rule === 'REQUIRED')"
        :options="optionsOf(field)"
        :placeholder="t('config.formFields.preview.choose')"
        @update:model-value="(value) => setValue(field, value)"
      />
      <UiInput
        v-else
        :model-value="textOf(field)"
        :label="labelOf(field, rule.rule === 'REQUIRED')"
        :type="field.type === 'NUMBER' ? 'number' : field.type === 'DATE' ? 'date' : 'text'"
        :hint="field.help ?? undefined"
        @update:model-value="(value) => setValue(field, value)"
      />
      <p
        v-if="rule.raisedByCondition"
        class="preview__hint"
        data-part="raised"
      >
        {{ t('config.formFields.preview.raised') }}
      </p>
    </div>
    <UiNotice
      v-if="preview.missing.length > 0"
      tone="warning"
      data-part="preview-blocked"
    >
      {{ t('config.formFields.preview.missing', { fields: missingNames }) }}
    </UiNotice>
    <UiNotice
      v-else
      tone="success"
      data-part="preview-ready"
    >
      {{ t('config.formFields.preview.ready') }}
    </UiNotice>
  </section>
</template>

<style scoped>
.preview {
  display: grid;
  gap: var(--space-3);
  align-content: start;
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.preview__title {
  margin: 0;
  font-size: var(--text-md);
}

.preview__hint {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.preview__field {
  display: grid;
  gap: var(--space-1);
}
</style>
