<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { Attachment, CustomFieldCatalog, CustomFieldErrorReason, TicketCustomFieldValue, Topic } from '@tasuke/sdk';
import { formatBytes } from '../../utils/attachments';
import { fieldFilesAsAttachments, fileCountText, pickableFiles } from '../../utils/file-custom-field';
import { askedFields } from '../../utils/missing-fields-request';
import { changedValues, inputOf, isFileRow, isHostListRow, isHostRow, isMultiRow, ticketFieldsView, valueText } from '../../utils/ticket-custom-fields';
import type { FieldInput, FieldRow, FieldValue, HostInput } from '../../utils/ticket-custom-fields';
import FieldFilePicker from './FieldFilePicker.vue';
import MessageAttachments from './MessageAttachments.vue';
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
 * what changed, and a refusal is said beside the field it names. The agent does not have the customer's site options (§7): a list of site options is corrected by
 * typing the option's value and its label, one line per option for a multiple selection of them (Q8); a multiple selection of fixed options is a group of
 * checkboxes. Context values (§8) are never here. Without a catalog (it could not be read), the values are shown by their keys, read-only.
 *
 * ADR-0143 §4, §8: a FILE field lists its files like the files of a message (name, size, preview, download, «Adjunto expirado»). Editing it, an agent takes files out and picks
 * others from the customer's files of the conversation (`candidates`); the form keeps the field's whole list of ids and sends it. There is no upload here.
 */
const props = withDefaults(defineProps<{ values: readonly TicketCustomFieldValue[]; catalog?: CustomFieldCatalog; topics: readonly Topic[]; topicId: string | null; canEdit: boolean; save: (values: Record<string, FieldValue>) => Promise<CustomFieldsSaveOutcome>; ticketId?: string; attachments?: readonly Attachment[]; candidates?: readonly Attachment[]; canAsk?: boolean }>(), { catalog: undefined, ticketId: '', attachments: () => [], candidates: () => [], canAsk: false });
/** ADR-0145 §8: «Pedir al cliente», with the names of the missing fields the customer fills. */
const emit = defineEmits<{ ask: [labels: string[]] }>();
const { t, te, locale } = useI18n();
const headingId = useId();

const view = computed(() => ticketFieldsView(props.values, props.catalog, props.topics, props.topicId));
const words = computed(() => ({ yes: t('tickets.customFields.yes'), no: t('tickets.customFields.no'), files: (count: number) => fileCountText(count, t) }));
const shown = computed(() => view.value.applicable.length > 0 || view.value.notApplicable.length > 0);

const editing = ref(false);
const busy = ref(false);
const inputs = ref<Record<string, FieldInput>>({});
const problems = ref<Record<string, CustomFieldErrorReason>>({});
const refusal = ref<string>();
const startEdit = (): void => {
  // A multiple selection of site options without a value starts with one empty line to type in.
  inputs.value = Object.fromEntries(view.value.applicable.map((row) => [row.key, isHostListRow(row) && pairsOf(inputOf(row)).length === 0 ? [{ value: '', label: '' }] : inputOf(row)]));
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
  if (reason === undefined) return undefined;
  // A value of site options has its own limits (100 characters the value, 120 the label).
  const host = `tickets.customFields.hostReasons.${reason}`;
  const file = `tickets.customFields.file.reasons.${reason}`;
  if (isFileRow(row) && te(file)) return t(file);
  return t((isHostRow(row) || isHostListRow(row)) && te(host) ? host : `tickets.customFields.reasons.${reason}`);
};
const hostOf = (row: FieldRow): HostInput => {
  const input = inputs.value[row.key];
  return typeof input === 'object' && !Array.isArray(input) ? (input as HostInput) : { value: '', label: '' };
};
/** ADR-0118 Q8: the options checked of a multiple selection, and one toggled, kept in the order of the options. */
const checkedOf = (row: FieldRow): readonly string[] => {
  const input = inputs.value[row.key];
  return Array.isArray(input) ? (input as readonly unknown[]).filter((item): item is string => typeof item === 'string') : [];
};
const toggle = (row: FieldRow, value: string, on: boolean): void => {
  const before = checkedOf(row);
  inputs.value[row.key] = (row.field?.options ?? []).map((option) => option.value).filter((option) => (option === value ? on : before.includes(option)));
};
/** The lines of a multiple selection of site options: one value and label each, added and removed by the agent. */
function pairsOf(input: FieldInput | undefined): readonly HostInput[] {
  return Array.isArray(input) ? (input as readonly unknown[]).filter((item): item is HostInput => typeof item === 'object' && item !== null) : [];
}
const setPair = (row: FieldRow, index: number, part: keyof HostInput, text: string): void => {
  inputs.value[row.key] = pairsOf(inputs.value[row.key]).map((pair, at) => (at === index ? { ...pair, [part]: text } : pair));
};
const addPair = (row: FieldRow): void => {
  inputs.value[row.key] = [...pairsOf(inputs.value[row.key]), { value: '', label: '' }];
};
const removePair = (row: FieldRow, index: number): void => {
  inputs.value[row.key] = pairsOf(inputs.value[row.key]).filter((_, at) => at !== index);
};
const setHost = (row: FieldRow, part: keyof HostInput, text: string): void => {
  inputs.value[row.key] = { ...hostOf(row), [part]: text };
};
// ADR-0143 §8: the refusals of a file are said for a field («Algún archivo no se puede poner en este campo»), not for a message.
const refusalText = computed(() => {
  if (refusal.value === undefined) return undefined;
  const file = `tickets.customFields.file.refusals.${refusal.value}`;
  return t(te(file) ? file : te(`errors.${refusal.value}`) ? `errors.${refusal.value}` : 'errors.UNKNOWN');
});

/** ADR-0143 §4: the files of a FILE row as the attachment list shows them. */
const known = computed(() => new Map([...props.attachments, ...props.candidates].map((file) => [file.id, file])));
const filesOf = (row: FieldRow): Attachment[] => fieldFilesAsAttachments(row.value?.files ?? [], known.value);
const fileList = (row: FieldRow): string => t('tickets.customFields.file.list', { field: row.label });
/** The ids the form holds for a FILE row, in order. */
const idsOf = (row: FieldRow): string[] => {
  const input = inputs.value[row.key];
  return Array.isArray(input) ? (input as readonly unknown[]).filter((item): item is string => typeof item === 'string') : [];
};
const maxFilesOf = (row: FieldRow): number => row.field?.maxFiles ?? 1;
/** What the form says of a file it holds: its name (the field's, else the agent view's) and size. */
const fileOf = (row: FieldRow, id: string): { name: string; size: string } => {
  const stored = row.value?.files?.find((file) => file.id === id);
  const found = known.value.get(id);
  const name = stored?.filename ?? found?.filename ?? t('tickets.customFields.file.unnamed');
  const size = stored?.size ?? found?.size;
  return { name, size: size === undefined ? '' : formatBytes(size, locale.value) };
};
const removeFile = (row: FieldRow, id: string): void => {
  inputs.value[row.key] = idsOf(row).filter((kept) => kept !== id);
};

/** The row whose files the agent is choosing, and the customer's files it may take: those that fit and that no field of the form holds. */
const picking = ref<FieldRow>();
const pickable = computed(() => {
  const row = picking.value;
  if (row?.field === undefined) return [];
  const taken = new Set(view.value.applicable.filter(isFileRow).flatMap(idsOf));
  return pickableFiles(props.candidates, row.field, taken);
});
const pick = (ids: string[]): void => {
  const row = picking.value;
  picking.value = undefined;
  if (row === undefined) return;
  inputs.value[row.key] = [...idsOf(row), ...ids].slice(0, maxFilesOf(row));
};
const optionsOf = (row: FieldRow) => (row.field?.options ?? []).map((option) => ({ value: option.value, label: option.label }));
const labelOf = (row: FieldRow): string => (row.required ? t('tickets.customFields.requiredLabel', { label: row.label }) : row.label);
const missingNames = computed(() => view.value.missing.map((row) => `«${row.label}»`).join(', '));
const asked = computed(() => (props.canAsk ? askedFields(view.value.missing) : []));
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
      <template
        v-if="asked.length > 0"
        #actions
      >
        <UiButton
          variant="secondary"
          data-part="ask-customer"
          @click="emit('ask', asked)"
        >
          {{ t('tickets.customFields.askCustomer') }}
        </UiButton>
      </template>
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
        <fieldset
          v-if="isFileRow(row)"
          class="fields__host"
          data-part="file-field"
        >
          <legend class="fields__legend">
            {{ labelOf(row) }}
          </legend>
          <p class="fields__hint">
            {{ t('tickets.customFields.file.limit', { files: fileCountText(maxFilesOf(row), t) }) }}
          </p>
          <ul
            v-if="idsOf(row).length > 0"
            class="fields__files"
            :aria-label="fileList(row)"
          >
            <li
              v-for="fileId in idsOf(row)"
              :key="fileId"
              class="fields__file"
            >
              <span
                class="fields__file-name"
                data-part="file-name"
              >{{ fileOf(row, fileId).name }}</span>
              <span class="fields__hint">{{ fileOf(row, fileId).size }}</span>
              <UiButton
                variant="link"
                data-part="file-remove"
                :aria-label="t('tickets.customFields.file.removeNamed', { name: fileOf(row, fileId).name })"
                @click="removeFile(row, fileId)"
              >
                {{ t('tickets.customFields.file.remove') }}
              </UiButton>
            </li>
          </ul>
          <UiButton
            v-if="idsOf(row).length < maxFilesOf(row)"
            class="fields__pick"
            variant="link"
            data-part="file-pick"
            @click="picking = row"
          >
            {{ t('tickets.customFields.file.pick') }}
          </UiButton>
        </fieldset>
        <UiCheckbox
          v-else-if="row.field?.type === 'CHECKBOX'"
          :model-value="inputs[row.key] === true"
          :label="labelOf(row)"
          @update:model-value="(on) => (inputs[row.key] = on)"
        />
        <fieldset
          v-else-if="isHostRow(row)"
          class="fields__host"
        >
          <legend class="fields__legend">
            {{ labelOf(row) }}
          </legend>
          <p
            class="fields__hint"
            data-part="host-hint"
          >
            {{ t('tickets.customFields.hostHint') }}
          </p>
          <UiInput
            :model-value="hostOf(row).label"
            :label="t('tickets.customFields.hostLabel')"
            data-part="host-label"
            @update:model-value="(text) => setHost(row, 'label', text)"
          />
          <UiInput
            :model-value="hostOf(row).value"
            :label="t('tickets.customFields.hostValue')"
            data-part="host-value"
            @update:model-value="(text) => setHost(row, 'value', text)"
          />
        </fieldset>
        <fieldset
          v-else-if="isMultiRow(row)"
          class="fields__host"
          data-part="multi-select"
        >
          <legend class="fields__legend">
            {{ labelOf(row) }}
          </legend>
          <UiCheckbox
            v-for="option in optionsOf(row)"
            :key="option.value"
            :model-value="checkedOf(row).includes(option.value)"
            :label="option.label"
            @update:model-value="(on) => toggle(row, option.value, on)"
          />
        </fieldset>
        <fieldset
          v-else-if="isHostListRow(row)"
          class="fields__host"
          data-part="host-list"
        >
          <legend class="fields__legend">
            {{ labelOf(row) }}
          </legend>
          <p class="fields__hint">
            {{ t('tickets.customFields.hostHint') }}
          </p>
          <div
            v-for="(pair, index) in pairsOf(inputs[row.key])"
            :key="index"
            class="fields__pair"
            data-part="host-line"
          >
            <UiInput
              :model-value="pair.label"
              :label="t('tickets.customFields.hostLineLabel', { number: index + 1 })"
              data-part="host-label"
              @update:model-value="(text) => setPair(row, index, 'label', text)"
            />
            <UiInput
              :model-value="pair.value"
              :label="t('tickets.customFields.hostLineValue', { number: index + 1 })"
              data-part="host-value"
              @update:model-value="(text) => setPair(row, index, 'value', text)"
            />
            <UiButton
              variant="quiet"
              data-part="host-remove"
              :aria-label="t('tickets.customFields.hostRemove', { number: index + 1 })"
              @click="removePair(row, index)"
            >
              {{ t('tickets.customFields.hostRemoveShort') }}
            </UiButton>
          </div>
          <UiButton
            variant="quiet"
            data-part="host-add"
            @click="addPair(row)"
          >
            {{ t('tickets.customFields.hostAdd') }}
          </UiButton>
        </fieldset>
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
          v-if="problemOf(row) && (row.field?.type === 'CHECKBOX' || row.field?.type === 'SELECT' || row.field?.type === 'MULTI_SELECT' || row.field?.type === 'FILE')"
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
          <MessageAttachments
            v-if="isFileRow(row) && filesOf(row).length > 0"
            :ticket-id="ticketId"
            :attachments="filesOf(row)"
            :label="fileList(row)"
          />
          <template v-else>
            {{ row.value === undefined ? t('tickets.customFields.noValue') : valueText(row, words) }}
          </template>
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
    <FieldFilePicker
      :open="picking !== undefined"
      :field="picking?.label ?? ''"
      :files="pickable"
      :remaining="picking === undefined ? 0 : maxFilesOf(picking) - idsOf(picking).length"
      @close="picking = undefined"
      @confirm="pick"
    />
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

.fields__host {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}

.fields__pair {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  gap: var(--space-2);
  align-items: end;
}

.fields__files {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.fields__file {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: var(--space-1) var(--space-2);
}

/* A grid item stretches and centres its label: the pick action sits at the start, under the list (or the hint). */
.fields__pick {
  justify-self: start;
}

.fields__file-name {
  overflow-wrap: anywhere;
}

.fields__legend {
  padding: 0;
  font-weight: 600;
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
