<script setup lang="ts">
import { computed, ref } from 'vue';
import type { AutomationRule, CustomField, CustomFieldCatalog, CustomFieldRule, OrganizationCustomFieldCatalog, Topic } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { addRequestOf, archivedFields, changeRequestOf, contextFields, fieldFileQuota, fieldLimit, fieldSentenceOf, formFields, moveField } from '../../utils/custom-fields';
import type { FieldDraft, FieldRule } from '../../utils/custom-fields';
import { adoptableFields, isAdopted, promotionBlocker, sharedChangeRequestOf } from '../../utils/organization-fields';
import { controllerCandidates, dependentsOf, rulesFor, subtopicWarnings } from '../../utils/form-rules';
import { emailAskOf, topicsWithUnaskedFields } from '../../utils/missing-fields-suggestion';
import { problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import { topicPath } from '../../utils/topic-tree';
import UiButton from '../ui/UiButton.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';
import ConfigDialog from './ConfigDialog.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import CustomFieldDialog from './CustomFieldDialog.vue';
import FieldRuleControl from './FieldRuleControl.vue';
import FormAdoptDialog from './FormAdoptDialog.vue';
import FormContextBlock from './FormContextBlock.vue';
import FormPreview from './FormPreview.vue';
import FormRulesHelp from './FormRulesHelp.vue';
import FormTopicList from './FormTopicList.vue';
import OrganizationFieldBadge from './OrganizationFieldBadge.vue';
import { isUnifyingField } from '../../utils/organization-field-unification';

/**
 * The «Formulario» page (ADR-0118 §9): the topics to look at the form through, the custom fields of the product in form order and a live preview of the widget's form.
 * Each field is said by its name, its key and a sentence of what the customer does with it, with the count against the limit of active fields; it is added, edited,
 * moved a place, archived (its values stay on the tickets, its topic rules go) and restored. For the topic in view, each field shows its rule and where it comes from
 * (this topic, an ancestor, its default), with «Volver a heredar»; its condition is said on it and on the field that controls it. A list that controls others and is seen
 * under one topic only is flagged as a subtopic in disguise. The CONTEXT fields are listed apart, in «Contexto», with the code the product sends them with. The panel
 * only offers what can work; the API decides, and its refusals are said in words.
 * ADR-0120 §12: a field the product uses from the organization says so («De la organización»); its name, help and options are the organization's (read-only, with a
 * link to `organizationPage` for who can open it) and the rest is the product's. It is not archived but no longer used («Dejar de usar»), and used again from
 * «Archivados». «Agregar un campo de la organización» lists the ones of `organizationFields` the product does not use (absent when it could not be read).
 * ADR-0120 §5: the organization's administrator (`canPromote`) passes an active field of the product to the organization («Pasar a la organización»), after a dialog
 * that says what happens (the same field becomes shared, nothing changes in the tickets, other products can then use it) and when it cannot be done.
 * ADR-0145 §4: for a product that receives e-mail (`receivesEmail`), each field says whether its customer is asked for it by e-mail and why not, and a topic that
 * requires fields no automation asks for says so, with the rule to create or edit (`suggest`, with the topic). It informs; it never writes a rule.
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
/** ADR-0145 §4-5: the topics whose required fields no automation asks for by e-mail, or asks for without the link, and what to do about it. */
const suggestions = computed(() => (props.receivesEmail === true && props.rules !== undefined ? topicsWithUnaskedFields(props.catalog, props.topics, props.rules) : undefined));
/** The list marks the topics nobody asks for: one whose fields are asked for without the link is not one of them. */
const unasked = computed(() => suggestions.value && new Map([...suggestions.value].filter(([, found]) => found.kind !== 'LINK')));
const suggestion = computed(() => {
  const topicId = selectedTopic.value;
  const found = topicId === null ? undefined : suggestions.value?.get(topicId);
  if (topicId === null || found === undefined) return undefined;
  const rule = found.kind === 'CREATE' ? '' : found.rule.name;
  return {
    topicId,
    text: t(`config.formFields.email.suggest.${found.kind}`, { topic: topicName(topicId), rule }),
    action: found.kind === 'CREATE' ? t('config.formFields.email.create') : t('config.formFields.email.edit', { rule }),
  };
});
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
    :unasked="unasked"
    @select="(topicId) => (selectedTopic = topicId)"
  />
  <div class="panel form__fields">
    <div class="panel__bar">
      <p
        class="panel__count cfg-muted"
        data-part="field-count"
      >
        {{ t('config.formFields.count', { active: limit.active, max: limit.max }) }}
      </p>
      <UiButton
        v-if="organizationFields !== undefined"
        variant="secondary"
        data-part="add-organization-field"
        :disabled="limit.reached || adoptable.length === 0"
        @click="openAdopt"
      >
        {{ t('config.formFields.organization.add') }}
      </UiButton>
      <ConfigPageAction>
        <UiButton
          data-part="new-field"
          :disabled="limit.reached"
          @click="openDialog(undefined)"
        >
          {{ t('config.formFields.add') }}
        </UiButton>
      </ConfigPageAction>
    </div>
    <UiNotice
      v-if="limit.reached"
      tone="warning"
      data-part="limit-reached"
    >
      {{ t('config.formFields.limitReached', { max: limit.max }) }}
    </UiNotice>
    <UiNotice
      v-for="warning in warnings"
      :key="warning.field.id"
      tone="warning"
      data-part="subtopic-warning"
    >
      {{ t('config.formFields.subtopicWarning', { field: warning.field.label, topic: warning.topic.name }) }}
    </UiNotice>
    <UiNotice
      v-if="fileQuota.exceeded"
      tone="warning"
      data-part="file-quota-warning"
    >
      {{ t('config.formFields.file.quotaWarning', { quota: fileQuota.quota }) }}
    </UiNotice>
    <UiNotice
      v-if="suggestion !== undefined"
      tone="info"
      data-part="email-suggestion"
    >
      {{ suggestion.text }}
      <template #actions>
        <UiButton
          variant="secondary"
          @click="emit('suggest', suggestion.topicId)"
        >
          {{ suggestion.action }}
        </UiButton>
      </template>
    </UiNotice>
    <FormRulesHelp />

    <UiState
      v-if="active.length === 0"
      kind="empty"
      :title="t('config.formFields.empty.title')"
      :description="t('config.formFields.empty.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('config.formFields.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">
            {{ t('config.formFields.columns.field') }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="form__rule-column"
          >
            {{ selectedTopic === null ? t('config.formFields.columns.rule') : t('config.formFields.columns.ruleIn', { topic: topicName(selectedTopic) }) }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="cfg-table__actions"
          >
            {{ t('config.actions') }}
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr
          v-for="(field, index) in active"
          :key="field.id"
          role="row"
          data-part="field"
          :data-key="field.key"
        >
          <td role="cell" :data-label="t('config.formFields.columns.field')">
            <span
              class="cfg-strong"
              data-part="field-name"
            >{{ field.label }}</span>
            <OrganizationFieldBadge v-if="isAdopted(field)" />
            <code class="field__key">{{ field.key }}</code>
            <span
              v-for="sentence in fieldSentenceOf(field, t)"
              :key="sentence"
              class="field__sentence"
              data-part="field-sentence"
            >{{ sentence }}</span>
            <span
              v-if="conditionText(field)"
              class="field__sentence"
              data-part="field-condition"
            >{{ conditionText(field) }}</span>
            <span
              v-if="controlsText(field)"
              class="field__sentence"
              data-part="field-controls"
            >{{ controlsText(field) }}</span>
            <span
              v-if="receivesEmail"
              class="field__sentence"
              data-part="field-email"
            >{{ t(`config.formFields.email.fields.${emailAskOf(field)}`) }}</span>
            <span
              v-if="isUnifyingField(field)"
              class="field__sentence cfg-muted"
              data-part="unifying"
            >{{ t('config.formFields.unifying') }}</span>
          </td>
          <td role="cell" :data-label="t('config.formFields.columns.rule')">
            <FieldRuleControl
              v-if="selectedTopic !== null && rules.get(field.id)"
              :field-label="field.label"
              :topic-name="topicName(selectedTopic)"
              :resolved="rules.get(field.id)!"
              :source-topic-name="rules.get(field.id)?.ruleTopicId ? topicName(rules.get(field.id)!.ruleTopicId) : undefined"
              :busy="ruleBusy !== undefined || isUnifyingField(field)"
              @set="(rule) => changeRule(field, rule)"
              @inherit="changeRule(field, 'INHERIT')"
            />
            <span
              v-else
              data-part="default-rule"
            >{{ t('config.formFields.byDefault', { rule: t(`config.formFields.rules.${field.defaultRule}.name`) }) }}</span>
          </td>
          <td role="cell" :data-label="t('config.actions')">
            <div class="cfg-actions">
              <UiButton
                variant="quiet"
                data-part="edit"
                :disabled="isUnifyingField(field)"
                @click="openDialog(field)"
              >
                {{ t('config.formFields.edit') }}
              </UiButton>
              <UiMenu
                :label="t('config.moreActionsOf', { name: field.label })"
                part="row-menu"
                floating
                panel-class="row-menu__panel"
              >
                <template #trigger>
                  <span
                    class="row-menu__dots"
                    aria-hidden="true"
                  >⋯</span>
                </template>
                <template #default="{ choose }">
                  <div class="menu__items">
                    <UiButton
                      v-if="index > 0"
                      variant="quiet"
                      data-part="move-up"
                      :disabled="moving"
                      @click="choose(() => move(field, 'up'))"
                    >
                      {{ t('config.formFields.moveUp') }}
                    </UiButton>
                    <UiButton
                      v-if="index < active.length - 1"
                      variant="quiet"
                      data-part="move-down"
                      :disabled="moving"
                      @click="choose(() => move(field, 'down'))"
                    >
                      {{ t('config.formFields.moveDown') }}
                    </UiButton>
                    <UiButton
                      v-if="canPromote && !isAdopted(field) && !isUnifyingField(field)"
                      variant="quiet"
                      data-part="promote"
                      @click="choose(() => openPromote(field))"
                    >
                      {{ t('config.formFields.organization.promote') }}
                    </UiButton>
                    <UiButton
                      v-if="!isUnifyingField(field)"
                      variant="quiet"
                      :data-part="isAdopted(field) ? 'stop-using' : 'archive'"
                      @click="choose(() => openArchive(field))"
                    >
                      {{ isAdopted(field) ? t('config.formFields.organization.stopUsing') : t('config.formFields.archive') }}
                    </UiButton>
                  </div>
                </template>
              </UiMenu>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <FormContextBlock
      :catalog="catalog"
      :can-promote="canPromote"
      @edit="openDialog"
      @archive="openArchive"
      @promote="openPromote"
    />

    <section
      v-if="archived.length > 0"
      class="archived"
      data-part="archived-fields"
    >
      <h2 class="archived__title">
        {{ t('config.formFields.archivedTitle') }}
      </h2>
      <p class="cfg-muted archived__hint">
        {{ t('config.formFields.archivedHint') }}
      </p>
      <ul class="archived__list">
        <li
          v-for="field in archived"
          :key="field.id"
          class="archived__item"
          data-part="archived-field"
        >
          <span class="cfg-strong">{{ field.label }}</span>
          <OrganizationFieldBadge v-if="isAdopted(field)" />
          <code class="field__key">{{ field.key }}</code>
          <UiButton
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
  .form {
    grid-template-columns: minmax(12rem, 15rem) minmax(0, 1fr);
  }

  /* Beside the fields the topics stay in view, bounded to the window, and their list scrolls on its own: choosing a topic far down no longer leaves the fields above. */
  .form__topics {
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

.form__rule-column {
  width: 18rem;
}

.field__key {
  margin-inline-start: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.field__sentence {
  display: block;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

/* «⋯» opens the rest of a row's actions in a panel that floats under it, aligned to the end of the row. */
.row-menu__dots {
  font-size: var(--text-lg);
  font-weight: 700;
  line-height: 1;
}

.panel :deep(.row-menu__panel) {
  inset-inline: auto 0;
  min-width: 14rem;
  padding: var(--space-1);
  text-align: start;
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

.archived__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.archived__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
</style>
