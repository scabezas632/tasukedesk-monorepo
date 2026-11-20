<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { CustomFieldCatalog, CustomFieldErrorReason, TicketCustomFieldValue, Topic } from '@tasuke/sdk';
import { changedValues, inputOf, ticketFieldsView, valueText } from '../../utils/ticket-custom-fields';
import type { FieldInput, FieldRow } from '../../utils/ticket-custom-fields';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/** What saving the values answered: done, or the code of the refusal and the keys it names. */
export type CustomFieldsSaveOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string; readonly fieldErrors: readonly { readonly key: string; readonly reason: CustomFieldErrorReason }[] };

/**
 * ADR-0118 §6, §10: the «Campos» section of the ticket. The values by their field's label, the fields the topic shows first and those it does not show folded apart («No
 * aplican a este tema»), with a warning when required fields are missing. Every agent with a role in the product edits them, as the topic (`canEdit`): the form sends only
 * what changed, and a refusal is said beside the field it names. Without a catalog (it could not be read), the values are shown by their keys, read-only.
 */
const props = withDefaults(defineProps<{ values: readonly TicketCustomFieldValue[]; catalog?: CustomFieldCatalog; topics: readonly Topic[]; topicId: string | null; canEdit: boolean; save: (values: Record<string, string | number | boolean | null>) => Promise<CustomFieldsSaveOutcome> }>(), { catalog: undefined });
const { t, te } = useI18n();
const headingId = useId();

const view = computed(() => ticketFieldsView(props.values, props.catalog, props.topics, props.topicId));
const words = computed(() => ({ yes: t('tickets.customFields.yes'), no: t('tickets.customFields.no') }));
const shown = computed(() => view.value.applicable.length > 0 || view.value.notApplicable.length > 0);

const editing = ref(false);
const busy = ref(false);
const inputs = ref<Record<string, FieldInput>>({});
const problems = ref<Record<string, CustomFieldErrorReason>>({});
const refusal = ref<string>();
const startEdit = (): void => {
  inputs.value = Object.fromEntries(view.value.applicable.map((row) => [row.key, inputOf(row)]));
  problems.value = {};
  refusal.value = undefined;
  editing.value = true;
};
// Another ticket, or the same one read again after a save elsewhere, closes the form: what it holds belonged to the earlier values.
watch(() => props.values, () => void (editing.value = false));

async function submit(): Promise<void> {
  if (busy.value) return;
  const { values, problems: found } = changedValues(view.value.applicable, inputs.value);
  problems.value = found;
  refusal.value = undefined;
  if (Object.keys(found).length > 0) return;
  if (Object.keys(values).length === 0) return void (editing.value = false);
  busy.value = true;
  try {
    const outcome = await props.save(values);
    if (outcome.ok) return void (editing.value = false);
    problems.value = Object.fromEntries(outcome.fieldErrors.map((error) => [error.key, error.reason]));
    refusal.value = outcome.code;
  } finally {
    busy.value = false;
  }
}

const problemOf = (row: FieldRow): string | undefined => {
  const reason = problems.value[row.key];
  return reason === undefined ? undefined : t(`tickets.customFields.reasons.${reason}`);
};
const refusalText = computed(() => (refusal.value === undefined ? undefined : t(te(`errors.${refusal.value}`) ? `errors.${refusal.value}` : 'errors.UNKNOWN')));
const optionsOf = (row: FieldRow) => (row.field?.options ?? []).map((option) => ({ value: option.value, label: option.label }));
const labelOf = (row: FieldRow): string => (row.required ? t('tickets.customFields.requiredLabel', { label: row.label }) : row.label);
const missingNames = computed(() => view.value.missing.map((row) => `«${row.label}»`).join(', '));
</script>

<template>
  <section
    v-if="shown"
    class="fields"
    data-part="custom-fields"
    :aria-labelledby="headingId"
  >
    <div class="fields__head">
      <h3
        :id="headingId"
        class="fields__title"
      >
        {{ t('tickets.customFields.title') }}
      </h3>
      <UiButton
        v-if="canEdit && catalog && !editing && view.applicable.length > 0"
        variant="quiet"
        data-part="edit-custom-fields"
        @click="startEdit"
      >
        {{ t('tickets.customFields.edit') }}
      </UiButton>
    </div>
    <UiNotice
      v-if="view.missing.length > 0"
      tone="warning"
      compact
      data-part="missing-required"
    >
      {{ t('tickets.customFields.missing', { fields: missingNames }) }}
    </UiNotice>

    <form
      v-if="editing"
      class="fields__form"
      novalidate
      data-part="custom-fields-form"
      @submit.prevent="submit"
    >
      <div
        v-for="row in view.applicable"
        :key="row.fieldId"
        :data-key="row.key"
      >
        <UiCheckbox
          v-if="row.field?.type === 'CHECKBOX'"
          :model-value="inputs[row.key] === true"
          :label="labelOf(row)"
          @update:model-value="(on) => (inputs[row.key] = on)"
        />
        <UiSelect
          v-else-if="row.field?.type === 'SELECT'"
          :model-value="String(inputs[row.key] ?? '')"
          :label="labelOf(row)"
          :options="optionsOf(row)"
          :placeholder="t('tickets.customFields.noValue')"
          @update:model-value="(value) => (inputs[row.key] = value)"
        />
        <UiInput
          v-else
          :model-value="String(inputs[row.key] ?? '')"
          :label="labelOf(row)"
          :type="row.field?.type === 'NUMBER' ? 'number' : row.field?.type === 'DATE' ? 'date' : 'text'"
          :error="problemOf(row)"
          @update:model-value="(value) => (inputs[row.key] = value)"
        />
        <p
          v-if="problemOf(row) && (row.field?.type === 'CHECKBOX' || row.field?.type === 'SELECT')"
          class="fields__problem"
          role="alert"
        >
          {{ problemOf(row) }}
        </p>
      </div>
      <UiNotice
        v-if="refusalText"
        tone="error"
        data-part="custom-fields-error"
      >
        {{ refusalText }}
      </UiNotice>
      <div class="fields__actions">
        <UiButton
          variant="quiet"
          data-part="cancel-custom-fields"
          @click="editing = false"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          type="submit"
          data-part="save-custom-fields"
          :busy="busy"
        >
          {{ t('common.save') }}
        </UiButton>
      </div>
    </form>
    <dl
      v-else
      class="fields__list"
    >
      <template
        v-for="row in view.applicable"
        :key="row.fieldId"
      >
        <dt
          class="fields__label"
          :data-key="row.key"
        >
          {{ row.label }}
        </dt>
        <dd
          class="fields__value"
          :class="{ 'fields__value--empty': row.value === undefined }"
          data-part="custom-field-value"
          :data-key="row.key"
        >
          {{ row.value === undefined ? t('tickets.customFields.noValue') : valueText(row, words) }}
        </dd>
      </template>
    </dl>

    <details
      v-if="view.notApplicable.length > 0"
      class="fields__apart"
      data-part="not-applicable"
    >
      <summary class="fields__summary">
        {{ t('tickets.customFields.notApplicable', { count: view.notApplicable.length }) }}
      </summary>
      <p class="fields__hint">
        {{ t('tickets.customFields.notApplicableHint') }}
      </p>
      <dl class="fields__list">
        <template
          v-for="row in view.notApplicable"
          :key="row.fieldId"
        >
          <dt class="fields__label">
            {{ row.archived ? t('tickets.customFields.archivedLabel', { label: row.label }) : row.label }}
          </dt>
          <dd
            class="fields__value"
            data-part="custom-field-value"
            :data-key="row.key"
          >
            {{ valueText(row, words) }}
          </dd>
        </template>
      </dl>
    </details>
  </section>
</template>

<style scoped>
.fields {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3) var(--space-4);
  font-size: var(--text-sm);
  border-bottom: 1px solid var(--color-line);
}

.fields__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.fields__title {
  margin: 0;
  font-size: var(--text-md);
}

.fields__list {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  align-items: baseline;
  margin: 0;
}

.fields__label {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-ink-muted);
}

.fields__value {
  margin: 0;
  overflow-wrap: anywhere;
}

.fields__value--empty,
.fields__hint {
  color: var(--color-ink-muted);
}

.fields__hint {
  margin: 0;
  font-size: var(--text-xs);
}

.fields__summary {
  display: flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 600;
  color: var(--color-action-text);
  cursor: pointer;
}

.fields__apart {
  display: grid;
  gap: var(--space-2);
}

.fields__form {
  display: grid;
  gap: var(--space-3);
}

.fields__problem {
  margin: var(--space-1) 0 0;
  font-weight: 600;
  padding: var(--space-1) var(--space-2);
  background: var(--color-error-bg);
  border: 2px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}

.fields__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}

@container (max-width: 15rem) {
  .fields__list {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
