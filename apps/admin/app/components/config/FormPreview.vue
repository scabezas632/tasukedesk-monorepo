<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { CustomField, CustomFieldCatalog, Topic } from '@tasuke/sdk';
import { previewHostOptions } from '../../utils/form-context';
import { previewOf } from '../../utils/form-rules';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0118 §9: a live preview of the widget's form for the topic in view, worked out with the widget's own resolver. The administrator tries values (they are kept on
 * this page only and never sent), fields appear and become required as conditions are met, and the preview says whether the customer could send the form. A list of
 * site options (§7) offers two sample options, the first one chosen as a page would with `field-values`, and says the real ones come from the site.
 */
const props = defineProps<{ catalog: CustomFieldCatalog; topics: readonly Topic[]; topicId: string | null; topicName: string }>();
const { t } = useI18n();
const headingId = useId();

/** The test values by key, as the widget sends them: text and dates as strings, a number as a number, a checkbox as a boolean, a multiple selection as a list (Q8). */
const values = ref<Record<string, string | number | boolean | readonly string[]>>({});
const samples = computed(() => [1, 2].map((number) => ({ value: `sample-${number}`, label: t('config.formFields.preview.sampleOption', { number }) })));
const hostOptions = computed(() => previewHostOptions(props.catalog, samples.value));
// A list of site options starts with its first sample chosen, once: what the administrator changes afterwards is theirs.
const preselected = new Set<string>();
watch(
  hostOptions,
  (options) => {
    const next = { ...values.value };
    for (const [key, offered] of Object.entries(options)) {
      if (preselected.has(key)) continue;
      preselected.add(key);
      const field = props.catalog.fields.find((candidate) => candidate.key === key);
      if (offered[0] !== undefined) next[key] = field?.type === 'MULTI_SELECT' ? [offered[0].value] : offered[0].value;
    }
    values.value = next;
  },
  { immediate: true },
);
const preview = computed(() => previewOf(props.catalog, props.topics, props.topicId, values.value, hostOptions.value));
/** How the preview draws a type. Exhaustive on purpose: a type added to the catalog fails the typecheck here instead of silently drawing a text input. */
type PreviewKind = 'checkbox' | 'multi' | 'select' | 'file' | 'input';
function previewKind(type: CustomField['type']): PreviewKind {
  switch (type) {
    case 'CHECKBOX':
      return 'checkbox';
    case 'MULTI_SELECT':
      return 'multi';
    case 'SELECT':
      return 'select';
    case 'FILE':
      return 'file';
    case 'TEXT':
    case 'NUMBER':
    case 'DATE':
      return 'input';
    default: {
      const unknown: never = type;
      return unknown;
    }
  }
}
const fromSite = (field: CustomField): boolean => field.source === 'HOST';

const textOf = (field: CustomField): string => {
  const value = values.value[field.key];
  return value === undefined || typeof value === 'boolean' || Array.isArray(value) ? '' : String(value);
};
/** ADR-0118 Q8: the options checked of a multiple selection, and one toggled, kept in the order of the options (none checked is no value). */
const checkedOf = (field: CustomField): readonly string[] => {
  const value: unknown = values.value[field.key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
};
function toggle(field: CustomField, value: string, on: boolean): void {
  const before = checkedOf(field);
  const next = { ...values.value };
  const checked = optionsOf(field).map((option) => option.value).filter((option) => (option === value ? on : before.includes(option)));
  if (checked.length === 0) delete next[field.key];
  else next[field.key] = checked;
  values.value = next;
}
function setValue(field: CustomField, raw: string | boolean): void {
  const next = { ...values.value };
  if (raw === '') delete next[field.key];
  else if (field.type === 'NUMBER' && typeof raw === 'string') next[field.key] = Number(raw);
  else next[field.key] = raw;
  values.value = next;
}
const optionsOf = (field: CustomField) => (hostOptions.value[field.key] ?? field.options).map((option) => ({ value: option.value, label: option.label }));
const labelOf = (field: CustomField, required: boolean): string => (required ? t('config.formFields.preview.requiredLabel', { label: field.label }) : field.label);
/** ADR-0143 §12: how many files the mock selector takes: «Hasta 3 archivos». */
const filesText = (field: CustomField): string => ((field.maxFiles ?? 1) === 1 ? t('config.formFields.file.preview.upToOne') : t('config.formFields.file.preview.upToMany', { count: field.maxFiles ?? 1 }));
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
        v-if="previewKind(field.type) === 'checkbox'"
        :model-value="values[field.key] === true"
        :label="labelOf(field, rule.rule === 'REQUIRED')"
        @update:model-value="(on) => setValue(field, on)"
      />
      <fieldset
        v-else-if="previewKind(field.type) === 'multi'"
        class="preview__group"
        data-part="preview-multi"
      >
        <legend class="preview__legend">
          {{ labelOf(field, rule.rule === 'REQUIRED') }}
        </legend>
        <UiCheckbox
          v-for="option in optionsOf(field)"
          :key="option.value"
          :model-value="checkedOf(field).includes(option.value)"
          :label="option.label"
          @update:model-value="(on) => toggle(field, option.value, on)"
        />
      </fieldset>
      <div
        v-else-if="previewKind(field.type) === 'file'"
        class="preview__file"
        data-part="preview-file"
      >
        <span
          :id="`${headingId}-${field.key}`"
          class="preview__legend"
        >{{ labelOf(field, rule.rule === 'REQUIRED') }}</span>
        <UiButton
          variant="secondary"
          :aria-describedby="`${headingId}-${field.key}-count`"
          :aria-labelledby="`${headingId}-${field.key}`"
          disabled
        >
          {{ (field.maxFiles ?? 1) === 1 ? t('config.formFields.file.preview.pickOne') : t('config.formFields.file.preview.pick') }}
        </UiButton>
        <span
          :id="`${headingId}-${field.key}-count`"
          class="preview__hint"
        >{{ filesText(field) }} · {{ t('config.formFields.file.preview.sample') }}</span>
      </div>
      <UiSelect
        v-else-if="previewKind(field.type) === 'select'"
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
        v-if="fromSite(field)"
        class="preview__hint"
        data-part="from-site"
      >
        {{ t('config.formFields.preview.fromSite') }}
      </p>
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

.preview__group {
  display: grid;
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}

.preview__file {
  display: grid;
  gap: var(--space-1);
  justify-items: start;
}

.preview__legend {
  padding: 0;
  font-weight: 600;
}
</style>
