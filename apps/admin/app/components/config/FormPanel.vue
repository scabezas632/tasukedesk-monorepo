<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { AutomationRule, CustomField, CustomFieldCatalog, CustomFieldRule, OrganizationCustomFieldCatalog, Topic } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { addRequestOf, archivedFields, changeRequestOf, contextFields, fieldFileQuota, fieldLimit, formFields, moveField } from '../../utils/custom-fields';
import type { FieldDraft, FieldRule } from '../../utils/custom-fields';
import { adoptableFields, isAdopted, promotionBlocker, sharedChangeRequestOf } from '../../utils/organization-fields';
import { controllerCandidates, dependentsOf, rulesFor, subtopicWarnings } from '../../utils/form-rules';
import { problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import { topicPath } from '../../utils/topic-tree';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';
import UiTabs from '../ui/UiTabs.vue';
import ConfigDialog from './ConfigDialog.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import CustomFieldDialog from './CustomFieldDialog.vue';
import FormFieldRow from './FormFieldRow.vue';
import FormAddField from './FormAddField.vue';
import FormAdoptDialog from './FormAdoptDialog.vue';
import FormContextBlock from './FormContextBlock.vue';
import FormNotices from './FormNotices.vue';
import type { FormNotice } from './FormNotices.vue';
import FormPreview from './FormPreview.vue';
import FormRulesHelp from './FormRulesHelp.vue';
import FormTopicEmail from './FormTopicEmail.vue';
import FormTopicList from './FormTopicList.vue';
import OrganizationFieldBadge from './OrganizationFieldBadge.vue';

/**
 * The «Formulario» page (ADR-0118 §9): the topics to look at the form through, the custom fields of the product in form order and a live preview of the widget's form.
 * Each field is said by its name, its key and a sentence of what the customer does with it, with the count against the limit of active fields; it is added, edited,
 * moved a place, archived (its values stay on the tickets, its topic rules go) and restored. For the topic in view, each field shows its rule and where it comes from
 * (this topic, an ancestor, its default), with «Volver a heredar»; its condition is said on it and on the field that controls it. A list that controls others and is seen
 * under one topic only is flagged as a subtopic in disguise. The CONTEXT fields are listed apart, in «Contexto», with the code the product sends them with. The panel
 * only offers what can work; the API decides, and its refusals are said in words.
 * ADR-0152 §1-§2, §8: each field is one line (`FormFieldRow`) with its rule as a segmented control and its details one click away, under a header of the columns; the base form
 * shows the default rules and says so. One field's details are open at a time (`openField`, which the notices that point at a field use).
 * ADR-0120 §12: a field the product uses from the organization says so («De la organización»); its name, help and options are the organization's (read-only, with a
 * link to `organizationPage` for who can open it) and the rest is the product's. It is not archived but no longer used («Dejar de usar»), and used again from
 * «Archivados». «Agregar un campo de la organización» lists the ones of `organizationFields` the product does not use (absent when it could not be read).
 * ADR-0120 §5: the organization's administrator (`canPromote`) passes an active field of the product to the organization («Pasar a la organización»), after a dialog
 * that says what happens (the same field becomes shared, nothing changes in the tickets, other products can then use it) and when it cannot be done.
 * ADR-0145 §4: for a product that receives e-mail (`receivesEmail`), each field says whether its customer is asked for it by e-mail and why not, and the topic in view that
 * requires fields says which rule asks for them or, when none does, the rule to create or edit (`FormTopicEmail`, `suggest` with the topic). It informs; it never writes a rule.
 * ADR-0152 §3-§5, §8-§9: the page is in tabs, «Formulario» (the fields), «Contexto» and «Archivados», each with its count. «Formulario» goes in this order: the toolbar (the count of
 * active fields, «¿Qué significa cada regla?», and «Agregar campo» with its menu), that help when open, one bar of notices (`FormNotices`), the line of the topic in view (e-mail, or
 * the note of the base form), the header of the columns glued to the list, and the list. The preview stays outside the tabs, beside the fields.
 */
const props = defineProps<{
  productId: string;
  catalog: CustomFieldCatalog;
  topics: readonly Topic[];
  submit: SubmitAction;
  organizationFields?: OrganizationCustomFieldCatalog;
  organizationPage?: string;
  canPromote?: boolean;
  receivesEmail?: boolean;
  /** The product's automation rules; absent when they could not be read, and then nothing is suggested. */
  rules?: readonly AutomationRule[];
}>();
const emit = defineEmits<{ suggest: [topicId: string] }>();
const { t, te } = useI18n();

// The topic the page looks through: `null` is a ticket without one, where every field has its default rule.
const selectedTopic = ref<string | null>(null);
const topicName = (topicId: string | null): string => (topicId === null ? t('config.formFields.topics.none') : (topicPath(props.topics, topicId)?.join(t('common.pathSeparator')) ?? '—'));
/** The rules of the topic in view, before any condition: what each row shows. */
const rules = computed(() => rulesFor(props.catalog, props.topics, selectedTopic.value));
const warnings = computed(() => subtopicWarnings(props.catalog, props.topics));

/** The fields of the customer's form, in form order; the CONTEXT ones are listed apart, in «Contexto» (§9), and never take a rule. */
const active = computed(() => formFields(props.catalog));
const archived = computed(() => archivedFields(props.catalog));
const limit = computed(() => fieldLimit(props.catalog));
/** ADR-0143 §2: the files the visible FILE fields of the topic in view add up to, against the quota of a ticket. */
const fileQuota = computed(() => fieldFileQuota(active.value.filter((field) => rules.value.get(field.id)?.rule !== 'HIDDEN')));
/** The parts of the page, with the count each says. */
type Tab = 'form' | 'context' | 'archived';
const tab = ref<Tab>('form');
const tabs = computed(() => [
  { id: 'form', label: t('config.formFields.tabs.form', { count: active.value.length }) },
  { id: 'context', label: t('config.formFields.tabs.context', { count: contextFields(props.catalog).length }) },
  { id: 'archived', label: t('config.formFields.tabs.archived', { count: archived.value.length }) },
]);
const tabLabel = computed(() => tabs.value.find((candidate) => candidate.id === tab.value)?.label);
/** ADR-0152 §8: the glossary of the rules, opened from the toolbar. */
const helpOpen = ref(false);
const helpId = useId();
/** The field whose details are open, if any: one at a time. */
const openFieldId = ref<string>();
const toggleField = (fieldId: string): void => {
  openFieldId.value = openFieldId.value === fieldId ? undefined : fieldId;
};
/** Opens the details of a field, for a notice that points at it: from any tab, which first goes to «Formulario», where the field is. */
function openField(fieldId: string): void {
  tab.value = 'form';
  openFieldId.value = fieldId;
}
defineExpose({ openField });
/** The warning of a field seen under one topic only, in words: said in its details and counted on its line. */
const warningText = (warning: (typeof warnings.value)[number]): string => t('config.formFields.subtopicWarning', { field: warning.field.label, topic: warning.topic.name });
const warningOf = (field: CustomField): string | undefined => {
  const found = warnings.value.find((warning) => warning.field.id === field.id);
  return found === undefined ? undefined : warningText(found);
};
/** ADR-0152 §3: what is wrong with the form itself, for the one bar of notices. The suggestion of an e-mail line is not a notice. */
const notices = computed<FormNotice[]>(() => [
  ...(limit.value.reached ? [{ id: 'limit', part: 'limit-reached' as const, text: t('config.formFields.limitReached', { max: limit.value.max }) }] : []),
  ...warnings.value.map((warning) => ({ id: `subtopic-${warning.field.id}`, part: 'subtopic-warning' as const, text: warningText(warning), fieldId: warning.field.id })),
  ...(fileQuota.value.exceeded ? [{ id: 'file-quota', part: 'file-quota-warning' as const, text: t('config.formFields.file.quotaWarning', { quota: fileQuota.value.quota }) }] : []),
]);
const labelOf = (fieldId: string): string => props.catalog.fields.find((field) => field.id === fieldId)?.label ?? '—';

/** A field's condition in a sentence: «Sube a Obligatorio si «Plataforma» es App móvil». */
function conditionText(field: CustomField): string | undefined {
  const condition = field.condition;
  if (condition === null) return undefined;
  const controller = props.catalog.fields.find((candidate) => candidate.id === condition.fieldId);
  const valueWord = (value: string): string =>
    controller?.type === 'CHECKBOX' ? t(value === 'true' ? 'config.formFields.condition.ticked' : 'config.formFields.condition.notTicked') : (controller?.options.find((option) => option.value === value)?.label ?? value);
  return t(controller?.type === 'MULTI_SELECT' ? 'config.formFields.condition.summaryContains' : 'config.formFields.condition.summary', { rule: t(`config.formFields.rules.${condition.raiseTo}.name`), field: controller?.label ?? '—', values: condition.values.map(valueWord).join(', ') });
}
/** The fields a controller raises, by name: said on the controller. */
const controlsText = (field: CustomField): string | undefined => {
  const dependents = dependentsOf(props.catalog, field.id);
  return dependents.length === 0 ? undefined : t('config.formFields.condition.controls', { fields: dependents.map((dependent) => `«${dependent.label}»`).join(', ') });
};

// The rule of a field on the topic in view: one change at a time, a refusal said in a toast.
const ruleBusy = ref<string>();
async function changeRule(field: CustomField, rule: CustomFieldRule | 'INHERIT'): Promise<void> {
  const topicId = selectedTopic.value;
  if (topicId === null || ruleBusy.value !== undefined) return;
  ruleBusy.value = field.id;
  try {
    const outcome = await props.submit(rule === 'INHERIT' ? { kind: 'fieldRule.clear', productId: props.productId, topicId, fieldId: field.id } : { kind: 'fieldRule.set', productId: props.productId, topicId, fieldId: field.id, rule });
    if (!outcome.ok) pushToast({ kind: 'error', message: t(problemMessageKey(outcome.code, (key) => te(key))) });
  } finally {
    ruleBusy.value = undefined;
  }
}

// Adding and editing share one dialog: no field is a new one.
const editing = ref<CustomField>();
const dialogOpen = ref(false);
const saveAction = useDialogAction(props.submit);
function openDialog(field: CustomField | undefined): void {
  editing.value = field;
  saveAction.reset();
  dialogOpen.value = true;
}
async function save(draft: FieldDraft): Promise<void> {
  const field = editing.value;
  const ok =
    field === undefined
      ? await saveAction.run({ kind: 'customField.add', productId: props.productId, field: addRequestOf(draft) })
      : await saveAction.run({ kind: 'customField.change', productId: props.productId, fieldId: field.id, field: isAdopted(field) ? sharedChangeRequestOf(field, draft) : changeRequestOf(draft) });
  if (ok) dialogOpen.value = false;
}

// Moving a field one place: the whole active order goes, as the API takes it.
const moving = ref(false);
async function move(field: CustomField, direction: 'up' | 'down'): Promise<void> {
  if (moving.value) return;
  moving.value = true;
  try {
    // The API takes every active field once: the context ones, which have no place in the form, go after the form fields.
    const fieldIds = [...moveField(active.value.map((candidate) => candidate.id), field.id, direction), ...contextFields(props.catalog).map((candidate) => candidate.id)];
    await props.submit({ kind: 'customField.reorder', productId: props.productId, fieldIds });
  } finally {
    moving.value = false;
  }
}

// Archiving says first what happens to the values and the rules; a field another one depends on is refused, naming it.
const archiving = ref<CustomField>();
const archiveAction = useDialogAction(props.submit);
const dependentName = computed(() => (archiveAction.dependentFieldId.value === undefined ? undefined : labelOf(archiveAction.dependentFieldId.value)));
function openArchive(field: CustomField): void {
  archiving.value = field;
  archiveAction.reset();
}
async function archive(): Promise<void> {
  const field = archiving.value;
  if (field === undefined) return;
  // ADR-0120 §7: a field of the organization is not archived by the product, which stops using it (only its entry; the other products keep it).
  if (await archiveAction.run({ kind: isAdopted(field) ? 'customField.stopUsing' : 'customField.archive', productId: props.productId, fieldId: field.id })) archiving.value = undefined;
}

// Restoring, within the limit.
const restoring = ref<CustomField>();
const restoreAction = useDialogAction(props.submit);
function openRestore(field: CustomField): void {
  restoring.value = field;
  restoreAction.reset();
}
async function restore(): Promise<void> {
  const field = restoring.value;
  if (field === undefined) return;
  // ADR-0120 §7: one the product stopped using comes back by using it again, which restores the same entry.
  if (await restoreAction.run(isAdopted(field) ? { kind: 'customField.adopt', productId: props.productId, fieldId: field.id } : { kind: 'customField.restore', productId: props.productId, fieldId: field.id })) restoring.value = undefined;
}
/** The words of the archive and restore dialogs, for a field of the product or one of the organization. */
const archiveCopy = computed(() => (archiving.value !== undefined && isAdopted(archiving.value) ? { title: 'stopUsingTitle', submit: 'stopUsing', text: 'stopUsingText' } : undefined));
const restoreCopy = computed(() => (restoring.value !== undefined && isAdopted(restoring.value) ? { title: 'useAgainTitle', submit: 'useAgain', text: 'useAgainText' } : undefined));

// ADR-0120 §5: passing a field of the product to the organization. What the organization would refuse is said beforehand; a refusal of the API, in its words.
const promoting = ref<CustomField>();
const promoteAction = useDialogAction(props.submit);
const blocker = computed(() => (promoting.value === undefined ? undefined : promotionBlocker(promoting.value, props.organizationFields)));
const blockerText = computed(() =>
  blocker.value === undefined ? undefined : t(`config.formFields.organization.promoteBlocked.${blocker.value}`, { key: promoting.value?.key ?? '', max: props.organizationFields?.maxActiveFields ?? 0 }),
);
const refusedKey = computed(() => (promoteAction.error.value === undefined ? undefined : `config.formFields.organization.promoteRefused.${promoteAction.error.value}`));
const refusedText = computed(() => (refusedKey.value !== undefined && te(refusedKey.value) ? t(refusedKey.value) : undefined));
function openPromote(field: CustomField): void {
  promoting.value = field;
  promoteAction.reset();
}
async function promote(): Promise<void> {
  const field = promoting.value;
  if (field === undefined || blocker.value !== undefined) return;
  if (await promoteAction.run({ kind: 'customField.promote', productId: props.productId, fieldId: field.id })) promoting.value = undefined;
}

// ADR-0120 §2: using a field of the organization the product has no entry for, with its rule.
const adoptOpen = ref(false);
const adoptAction = useDialogAction(props.submit);
const adoptable = computed(() => (props.organizationFields === undefined ? [] : adoptableFields(props.organizationFields, props.catalog)));
function openAdopt(): void {
  adoptAction.reset();
  adoptOpen.value = true;
}
async function adopt(choice: { fieldId: string; defaultRule?: FieldRule }): Promise<void> {
  if (await adoptAction.run({ kind: 'customField.adopt', productId: props.productId, ...choice })) adoptOpen.value = false;
}
</script>

<template>
  <div class="form-frame">
  <div class="form">
  <FormTopicList
    class="form__topics"
    :catalog="catalog"
    :topics="topics"
    :selected="selectedTopic"
    @select="(topicId) => (selectedTopic = topicId)"
  />
  <div class="panel form__fields">
    <ConfigPageAction>
      <FormAddField
        :limit-reached="limit.reached"
        :organization="organizationFields !== undefined"
        :adoptable="adoptable.length > 0"
        @new="openDialog(undefined)"
        @organization="openAdopt"
      />
    </ConfigPageAction>
    <UiTabs
      v-model="tab"
      :tabs="tabs"
      :label="t('config.formFields.tabs.label')"
    />

    <div
      v-if="tab === 'form'"
      class="panel__part"
      role="tabpanel"
      :aria-label="tabLabel"
    >
      <div class="panel__bar">
        <p
          class="panel__count cfg-muted"
          data-part="field-count"
        >
          {{ t('config.formFields.count', { active: limit.active, max: limit.max }) }}
        </p>
        <UiButton
          variant="quiet"
          data-part="rules-help-toggle"
          :aria-expanded="helpOpen"
          :aria-controls="helpId"
          @click="helpOpen = !helpOpen"
        >
          {{ t('config.formFields.helpToggle') }}
        </UiButton>
      </div>
      <FormRulesHelp
        v-if="helpOpen"
        :id="helpId"
      />
      <FormNotices
        :notices="notices"
        @show="openField"
      />

      <UiState
        v-if="active.length === 0"
        kind="empty"
        :title="t('config.formFields.empty.title')"
        :description="t('config.formFields.empty.text')"
      />
      <div
        v-else
        class="fields"
      >
        <p
          v-if="selectedTopic === null"
          class="fields__note cfg-muted"
          data-part="base-note"
        >
          {{ t('config.formFields.baseNote') }}
        </p>
        <FormTopicEmail
          :product-id="productId"
          :catalog="catalog"
          :topics="topics"
          :topic-id="selectedTopic"
          :topic-name="topicName(selectedTopic)"
          :receives-email="receivesEmail"
          :rules="props.rules"
          @suggest="(topicId) => emit('suggest', topicId)"
        />
        <div class="fields__card">
        <div
          class="fields__columns"
          data-part="field-columns"
        >
          <span class="fields__field">{{ t('config.formFields.columns.field') }}</span>
          <span class="fields__rule">{{ selectedTopic === null ? t('config.formFields.columns.ruleBase') : t('config.formFields.columns.ruleIn', { topic: topicName(selectedTopic) }) }}</span>
          <span class="fields__actions" />
        </div>
      <ul
        class="fields__list"
        :aria-label="t('config.formFields.table')"
      >
        <FormFieldRow
          v-for="(field, index) in active"
          :key="field.id"
          :field="field"
          :first="index === 0"
          :last="index === active.length - 1"
          :expanded="openFieldId === field.id"
          :resolved="selectedTopic === null ? undefined : rules.get(field.id)"
          :topic-name="topicName(selectedTopic)"
          :source-topic-name="selectedTopic !== null && rules.get(field.id)?.ruleTopicId ? topicName(rules.get(field.id)!.ruleTopicId) : undefined"
          :rule-busy="ruleBusy !== undefined"
          :moving="moving"
          :can-promote="canPromote"
          :receives-email="receivesEmail"
          :condition="conditionText(field)"
          :controls="controlsText(field)"
          :controls-count="dependentsOf(catalog, field.id).length"
          :warning="warningOf(field)"
          @toggle="toggleField(field.id)"
          @set="(rule) => changeRule(field, rule)"
          @inherit="changeRule(field, 'INHERIT')"
          @edit="openDialog(field)"
          @move="(direction) => move(field, direction)"
          @promote="openPromote(field)"
          @archive="openArchive(field)"
        />
      </ul>
        </div>
      </div>
    </div>

    <div
      v-else-if="tab === 'context'"
      class="panel__part"
      role="tabpanel"
      :aria-label="tabLabel"
    >
      <FormContextBlock
        :catalog="catalog"
        :can-promote="canPromote"
        @edit="openDialog"
        @archive="openArchive"
        @promote="openPromote"
      />
    </div>

    <section
      v-else
      class="archived"
      role="tabpanel"
      :aria-label="tabLabel"
      data-part="archived-fields"
    >
      <h2 class="archived__title sr-only">
        {{ t('config.formFields.archivedTitle') }}
      </h2>
      <p class="cfg-muted archived__hint">
        {{ t('config.formFields.archivedHint') }}
      </p>
      <p
        v-if="archived.length === 0"
        class="cfg-muted archived__hint"
        data-part="archived-empty"
      >
        {{ t('config.formFields.archivedEmpty') }}
      </p>
      <ul
        v-else
        class="archived__list"
      >
        <li
          v-for="field in archived"
          :key="field.id"
          class="archived__item"
          data-part="archived-field"
        >
          <span class="cfg-strong">{{ field.label }}</span>
          <OrganizationFieldBadge v-if="isAdopted(field)" />
          <code class="archived__key">{{ field.key }}</code>
          <UiButton
            class="archived__action"
            variant="quiet"
            :data-part="isAdopted(field) ? 'use-again' : 'restore'"
            :disabled="limit.reached"
            @click="openRestore(field)"
          >
            {{ isAdopted(field) ? t('config.formFields.organization.useAgain') : t('config.formFields.restore') }}
          </UiButton>
        </li>
      </ul>
    </section>

    <CustomFieldDialog
      :open="dialogOpen"
      :field="editing"
      :shared="editing !== undefined && isAdopted(editing)"
      :organization-page="organizationPage"
      :busy="saveAction.busy.value"
      :error="saveAction.error.value"
      :error-field="saveAction.field.value"
      :error-reason="saveAction.reason.value"
      :controllers="controllerCandidates(catalog, editing?.id)"
      @submit="save"
      @close="dialogOpen = false"
    />

    <ConfigDialog
      :open="archiving !== undefined"
      :title="archiveCopy ? t(`config.formFields.organization.${archiveCopy.title}`, { name: archiving?.label ?? '' }) : t('config.formFields.archiveTitle', { name: archiving?.label ?? '' })"
      :submit-label="archiveCopy ? t(`config.formFields.organization.${archiveCopy.submit}`) : t('config.formFields.archive')"
      :busy="archiveAction.busy.value"
      :error="archiveAction.error.value"
      @submit="archive"
      @close="archiving = undefined"
    >
      <p>{{ archiveCopy ? t(`config.formFields.organization.${archiveCopy.text}`) : t('config.formFields.archiveText') }}</p>
      <p
        v-if="dependentName !== undefined"
        data-part="dependent"
      >
        {{ t('config.formFields.archiveControls', { name: dependentName }) }}
      </p>
    </ConfigDialog>

    <ConfigDialog
      :open="restoring !== undefined"
      :title="restoreCopy ? t(`config.formFields.organization.${restoreCopy.title}`, { name: restoring?.label ?? '' }) : t('config.formFields.restoreTitle', { name: restoring?.label ?? '' })"
      :submit-label="restoreCopy ? t(`config.formFields.organization.${restoreCopy.submit}`) : t('config.formFields.restore')"
      :busy="restoreAction.busy.value"
      :error="restoreAction.error.value"
      @submit="restore"
      @close="restoring = undefined"
    >
      <p>{{ restoreCopy ? t(`config.formFields.organization.${restoreCopy.text}`) : t('config.formFields.restoreText') }}</p>
    </ConfigDialog>

    <ConfigDialog
      v-if="canPromote"
      :open="promoting !== undefined"
      :title="t('config.formFields.organization.promoteTitle', { name: promoting?.label ?? '' })"
      :submit-label="t('config.formFields.organization.promote')"
      :busy="promoteAction.busy.value"
      :disabled="blocker !== undefined"
      :error="refusedText === undefined ? promoteAction.error.value : undefined"
      @submit="promote"
      @close="promoting = undefined"
    >
      <p data-part="promote-text">
        {{ t('config.formFields.organization.promoteText') }}
      </p>
      <p data-part="promote-keeps">
        {{ t('config.formFields.organization.promoteKeeps') }}
      </p>
      <p
        class="cfg-muted"
        data-part="promote-when-not"
      >
        {{ t('config.formFields.organization.promoteWhenNot') }}
      </p>
      <UiNotice
        v-if="blockerText !== undefined"
        tone="warning"
        data-part="promote-blocked"
      >
        {{ blockerText }}
      </UiNotice>
      <UiNotice
        v-if="refusedText !== undefined"
        tone="error"
        data-part="promote-refused"
      >
        {{ refusedText }}
      </UiNotice>
    </ConfigDialog>

    <FormAdoptDialog
      v-if="organizationFields !== undefined"
      :open="adoptOpen"
      :organization="organizationFields"
      :catalog="catalog"
      :busy="adoptAction.busy.value"
      :error="adoptAction.error.value"
      @submit="adopt"
      @close="adoptOpen = false"
    />
  </div>
  <FormPreview
    class="form__preview"
    :catalog="catalog"
    :topics="topics"
    :topic-id="selectedTopic"
    :topic-name="topicName(selectedTopic)"
  />
  </div>
  </div>
</template>

<style scoped>
/* One column on a phone and a narrow work area; the topics beside the fields from 56rem of the page; the preview at the end of the row from 88rem. */
.form-frame {
  container-type: inline-size;
}

.form {
  display: grid;
  gap: var(--space-4);
}

@container (min-width: 56rem) {
  /* The topics span both rows, so a short tab (Contexto, Archivados) keeps the preview right under it: the spare height goes to the last row, under the preview. */
  .form {
    grid-template-columns: minmax(12rem, 15rem) minmax(0, 1fr);
    grid-template-rows: auto 1fr;
  }

  /* Beside the fields the topics stay in view, bounded to the window, and their list scrolls on its own: choosing a topic far down no longer leaves the fields above. */
  .form__topics {
    grid-row: 1 / span 2;
    position: sticky;
    top: var(--space-4);
    max-height: calc(100dvh - 2 * var(--space-4));
  }

  .form__preview {
    grid-column: 2;
  }
}

@container (min-width: 88rem) {
  .form {
    grid-template-columns: minmax(12rem, 15rem) minmax(0, 1fr) minmax(18rem, 22rem);
  }

  /* The preview follows the page too, so the form of the chosen topic is always in view. */
  .form__preview {
    grid-column: 3;
    position: sticky;
    top: var(--space-4);
    max-height: calc(100dvh - 2 * var(--space-4));
    overflow-y: auto;
  }
}

/* Each column is as tall as its own content: none stretches to the tallest one (a long topic list made the fields' rows and gaps grow). */
.form__topics,
.form__fields,
.form__preview {
  align-self: start;
}

.panel {
  display: grid;
  gap: var(--space-3);
}

.panel__part {
  display: grid;
  gap: var(--space-3);
}

.panel__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-3);
}

.panel__count {
  flex: 1 1 18rem;
  margin: 0;
  font-size: var(--text-sm);
}

/* The columns of the list: a header glued to the list, the same widths as the rule and the actions of each line (set by the row). It hides when the list is narrow, where a line wraps. */
.fields {
  container-type: inline-size;
}

.fields__note {
  margin: 0 0 var(--space-3);
  font-size: var(--text-sm);
}

/* The header and the list are one white raised surface on the canvas, as every list of the panel (DESIGN.md); the rows inside stay flat. */
.fields__card {
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.fields__columns {
  display: flex;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-line);
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.fields__field {
  flex: 1 1 auto;
  padding-inline-start: 2.75rem;
}

.fields__rule {
  flex: none;
  width: 15.75rem;
}

.fields__actions {
  flex: none;
  width: 9rem;
}

.fields__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

@container (max-width: 44rem) {
  .fields__columns {
    display: none;
  }
}

.archived {
  display: grid;
  gap: var(--space-2);
}

.archived__title {
  margin: 0;
  font-size: var(--text-md);
}

.archived__hint {
  margin: 0;
  font-size: var(--text-sm);
}

/* A white raised surface on the canvas, as the list of the «Formulario» tab (DESIGN.md); the rows inside stay flat. */
.archived__list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.archived__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
}

.archived__item + .archived__item {
  border-top: 1px solid var(--color-line);
}

.archived__key {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.archived__action {
  margin-inline-start: auto;
}
</style>
