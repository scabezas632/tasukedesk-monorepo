<script setup lang="ts">
import { computed, ref } from 'vue';
import type { CustomField, CustomFieldCatalog } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { activeFields, archivedFields, draftOptions, fieldLimit, moveField } from '../../utils/custom-fields';
import type { FieldDraft } from '../../utils/custom-fields';
import UiButton from '../ui/UiButton.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';
import ConfigDialog from './ConfigDialog.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import CustomFieldDialog from './CustomFieldDialog.vue';

/**
 * The «Formulario» page (ADR-0118 §9): the custom fields of the product in form order, each said by its name, its key and a sentence of what the customer does with it,
 * with the count against the limit of active fields. A field is added, edited, moved a place, archived (its values stay on the tickets, its topic rules go) and restored.
 * The panel only offers what can work (no new field at the limit); the API decides, and its refusals are said in words.
 */
const props = defineProps<{ productId: string; catalog: CustomFieldCatalog; submit: SubmitAction }>();
const { t } = useI18n();

const active = computed(() => activeFields(props.catalog));
const archived = computed(() => archivedFields(props.catalog));
const limit = computed(() => fieldLimit(props.catalog));
const labelOf = (fieldId: string): string => props.catalog.fields.find((field) => field.id === fieldId)?.label ?? '—';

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
  const help = draft.help.trim() === '' ? null : draft.help.trim();
  const common = { label: draft.label.trim(), help, options: draftOptions(draft), defaultRule: draft.defaultRule, visibleToCustomer: draft.visibleToCustomer, sharedWithIntegrations: draft.sharedWithIntegrations };
  const ok =
    field === undefined
      ? await saveAction.run({ kind: 'customField.add', productId: props.productId, field: { key: draft.key.trim(), type: draft.type, fill: 'MANUAL', ...common, condition: null } })
      : await saveAction.run({ kind: 'customField.change', productId: props.productId, fieldId: field.id, field: { ...common, condition: field.condition } });
  if (ok) dialogOpen.value = false;
}

// Moving a field one place: the whole active order goes, as the API takes it.
const moving = ref(false);
async function move(field: CustomField, direction: 'up' | 'down'): Promise<void> {
  if (moving.value) return;
  moving.value = true;
  try {
    await props.submit({ kind: 'customField.reorder', productId: props.productId, fieldIds: moveField(active.value.map((candidate) => candidate.id), field.id, direction) });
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
  if (await archiveAction.run({ kind: 'customField.archive', productId: props.productId, fieldId: field.id })) archiving.value = undefined;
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
  if (await restoreAction.run({ kind: 'customField.restore', productId: props.productId, fieldId: field.id })) restoring.value = undefined;
}
</script>

<template>
  <div class="panel">
    <div class="panel__bar">
      <p
        class="panel__count cfg-muted"
        data-part="field-count"
      >
        {{ t('config.formFields.count', { active: limit.active, max: limit.max }) }}
      </p>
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
            class="cfg-table__narrow"
          >
            {{ t('config.formFields.columns.rule') }}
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
            <code class="field__key">{{ field.key }}</code>
            <span
              class="field__sentence"
              data-part="field-sentence"
            >{{ t(`config.formFields.types.${field.type}.sentence`) }}</span>
          </td>
          <td role="cell" :data-label="t('config.formFields.columns.rule')">
            <span data-part="default-rule">{{ t('config.formFields.byDefault', { rule: t(`config.formFields.rules.${field.defaultRule}.name`) }) }}</span>
          </td>
          <td role="cell" :data-label="t('config.actions')">
            <div class="cfg-actions">
              <UiButton
                variant="quiet"
                data-part="edit"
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
                      variant="quiet"
                      data-part="archive"
                      @click="choose(() => openArchive(field))"
                    >
                      {{ t('config.formFields.archive') }}
                    </UiButton>
                  </div>
                </template>
              </UiMenu>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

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
          <code class="field__key">{{ field.key }}</code>
          <UiButton
            variant="quiet"
            data-part="restore"
            :disabled="limit.reached"
            @click="openRestore(field)"
          >
            {{ t('config.formFields.restore') }}
          </UiButton>
        </li>
      </ul>
    </section>

    <CustomFieldDialog
      :open="dialogOpen"
      :field="editing"
      :busy="saveAction.busy.value"
      :error="saveAction.error.value"
      :error-field="saveAction.field.value"
      @submit="save"
      @close="dialogOpen = false"
    />

    <ConfigDialog
      :open="archiving !== undefined"
      :title="t('config.formFields.archiveTitle', { name: archiving?.label ?? '' })"
      :submit-label="t('config.formFields.archive')"
      :busy="archiveAction.busy.value"
      :error="archiveAction.error.value"
      @submit="archive"
      @close="archiving = undefined"
    >
      <p>{{ t('config.formFields.archiveText') }}</p>
      <p
        v-if="dependentName !== undefined"
        data-part="dependent"
      >
        {{ t('config.formFields.archiveControls', { name: dependentName }) }}
      </p>
    </ConfigDialog>

    <ConfigDialog
      :open="restoring !== undefined"
      :title="t('config.formFields.restoreTitle', { name: restoring?.label ?? '' })"
      :submit-label="t('config.formFields.restore')"
      :busy="restoreAction.busy.value"
      :error="restoreAction.error.value"
      @submit="restore"
      @close="restoring = undefined"
    >
      <p>{{ t('config.formFields.restoreText') }}</p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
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
