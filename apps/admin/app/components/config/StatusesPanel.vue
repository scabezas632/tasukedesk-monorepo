<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Status, StatusCategory } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemMessageKey } from '../../utils/problem';
import { CATEGORY_ORDER, cleanName, statusActions, statusGroups } from '../../utils/product-config';
import StatusSeal from '../tickets/StatusSeal.vue';
import UiButton from '../ui/UiButton.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import UiInput from '../ui/UiInput.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiState from '../ui/UiState.vue';
import UiSelect from '../ui/UiSelect.vue';
import ConfigDialog from './ConfigDialog.vue';

/**
 * The status catalog of the product by its six fixed categories. A status is renamed, archived (never deleted) or made the default NEW one; it is offered only what the API would not refuse
 * for certain, and a refusal that depends on the rest (the last active status of a category, the workflow in use) is said in words where it happened. The category and the sync role never change.
 */
const props = defineProps<{ productId: string; statuses: readonly Status[]; defaultNewStatusId: string; submit: SubmitAction }>();
const { t, te } = useI18n();

const groups = computed(() => statusGroups(props.statuses));
const actions = (status: Status) => statusActions(status, props.defaultNewStatusId);
const isDefault = (status: Status): boolean => status.id === props.defaultNewStatusId;
const hasActions = (status: Status): boolean => Object.values(actions(status)).some(Boolean);
/** A press in the «⋯» menu closes it first, then acts (a dialog takes the focus from there). */
const fromMenu = (close: (returnFocus?: boolean) => void, act: () => unknown): void => {
  close(false);
  void act();
};

// Making a status the default has no dialog: a refusal is said next to the tables.
const notice = ref<string>();
const defaulting = useDialogAction(props.submit);
async function makeDefault(status: Status): Promise<void> {
  notice.value = undefined;
  if (!(await defaulting.run({ kind: 'status.default', productId: props.productId, statusId: status.id }))) notice.value = defaulting.error.value;
}

// Adding.
const adding = ref(false);
const addAction = useDialogAction(props.submit);
const newName = ref('');
const newCategory = ref<StatusCategory>('OPEN');
const nameError = ref<string>();
const fieldError = (reason: 'EMPTY' | 'TOO_LONG'): string => t(reason === 'EMPTY' ? 'config.name.empty' : 'config.name.tooLong');
function openAdd(): void {
  newName.value = '';
  newCategory.value = 'OPEN';
  nameError.value = undefined;
  addAction.reset();
  adding.value = true;
}
async function add(): Promise<void> {
  const name = cleanName(newName.value);
  if (!name.ok) return void (nameError.value = fieldError(name.reason));
  nameError.value = undefined;
  if (await addAction.run({ kind: 'status.add', productId: props.productId, name: name.value, category: newCategory.value })) adding.value = false;
}

// Renaming.
const renaming = ref<Status>();
const renameAction = useDialogAction(props.submit);
const renameDraft = ref('');
const renameError = ref<string>();
function openRename(status: Status): void {
  renaming.value = status;
  renameDraft.value = status.name;
  renameError.value = undefined;
  renameAction.reset();
}
async function rename(): Promise<void> {
  const status = renaming.value;
  if (status === undefined) return;
  const name = cleanName(renameDraft.value);
  if (!name.ok) return void (renameError.value = fieldError(name.reason));
  renameError.value = undefined;
  if (name.value === status.name) return void (renaming.value = undefined); // nothing to ask
  if (await renameAction.run({ kind: 'status.rename', productId: props.productId, statusId: status.id, name: name.value })) renaming.value = undefined;
}

// Archiving.
const archiving = ref<Status>();
const archiveAction = useDialogAction(props.submit);
function openArchive(status: Status): void {
  archiving.value = status;
  archiveAction.reset();
}
async function archive(): Promise<void> {
  const status = archiving.value;
  if (status === undefined) return;
  if (await archiveAction.run({ kind: 'status.archive', productId: props.productId, statusId: status.id })) archiving.value = undefined;
}
</script>

<template>
  <div class="panel">
    <ConfigPageAction>
      <UiButton
        data-part="new-status"
        @click="openAdd"
      >
        {{ t('config.statuses.add') }}
      </UiButton>
    </ConfigPageAction>

    <p
      v-if="notice"
      class="panel__notice"
      role="alert"
      data-part="notice"
    >
      {{ t(problemMessageKey(notice, (key) => te(key))) }}
    </p>

    <!-- One table for the whole catalog: a seal row heads each category, so the columns are the same from one category to the next (DESIGN.md, summary cards). -->
    <table
      class="cfg-table statuses"
      role="table"
      :aria-label="t('config.statuses.catalog')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">
            {{ t('config.statuses.status') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('config.statuses.detail') }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="statuses__menu-col"
          >
            <span class="sr-only">{{ t('config.actions') }}</span>
          </th>
        </tr>
      </thead>
      <tbody
        v-for="group in groups"
        :key="group.category"
        role="rowgroup"
        class="statuses__group"
        :data-category="group.category"
      >
        <tr
          role="row"
          class="statuses__seal-row"
        >
          <th
            scope="rowgroup"
            colspan="3"
            role="rowheader"
          >
            <span class="statuses__seal">
              <StatusSeal
                :category="group.category"
                :name="t(`tickets.category.${group.category}`)"
              />
              <span class="cfg-muted statuses__count">{{ group.statuses.length }}</span>
            </span>
          </th>
        </tr>
        <tr
          v-if="group.statuses.length === 0"
          role="row"
        >
          <td
            role="cell"
            colspan="3"
            class="statuses__empty"
          >
            <UiState
              kind="empty"
              compact
              :title="t('config.statuses.categoryEmpty')"
            />
          </td>
        </tr>
        <tr
          v-for="status in group.statuses"
          :key="status.id"
          role="row"
        >
          <td role="cell" :data-label="t('config.statuses.status')">
            <span
              class="cfg-strong"
              data-part="name"
            >{{ status.name }}</span>
          </td>
          <td role="cell" :data-label="t('config.statuses.detail')">
            <span
              v-if="isDefault(status)"
              class="cfg-tag"
              data-part="default"
              :title="t('config.statuses.defaultHint')"
            >{{ t('config.statuses.default') }}</span>
            <span
              v-if="status.syncRole"
              class="cfg-tag"
              data-part="sync-role"
              :title="t('config.statuses.syncRoleLabel', { role: t(`config.statuses.syncRole.${status.syncRole}`) })"
            >{{ t(`config.statuses.syncRole.${status.syncRole}`) }}</span>
            <span
              v-if="status.archived"
              class="cfg-tag cfg-tag--archived"
              data-part="archived"
            >{{ t('config.archived') }}</span>
          </td>
          <td
            role="cell"
            class="statuses__menu"
            :data-label="t('config.actions')"
          >
            <UiMenu
              v-if="hasActions(status)"
              :label="t('config.statuses.more', { status: status.name })"
              part="status-menu"
              floating
              panel-class="statuses__panel"
            >
              <template #trigger>
                <span
                  class="statuses__dots"
                  aria-hidden="true"
                >⋯</span>
              </template>
              <template #default="{ close }">
                <div class="statuses__items">
                  <UiButton
                    v-if="actions(status).makeDefault"
                    variant="quiet"
                    data-part="make-default"
                    :busy="defaulting.busy.value"
                    @click="fromMenu(close, () => makeDefault(status))"
                  >
                    {{ t('config.statuses.makeDefault') }}
                  </UiButton>
                  <UiButton
                    v-if="actions(status).rename"
                    variant="quiet"
                    data-part="rename"
                    @click="fromMenu(close, () => openRename(status))"
                  >
                    {{ t('config.statuses.rename') }}
                  </UiButton>
                  <UiButton
                    v-if="actions(status).archive"
                    variant="quiet"
                    data-part="archive"
                    @click="fromMenu(close, () => openArchive(status))"
                  >
                    {{ t('config.statuses.archive') }}
                  </UiButton>
                </div>
              </template>
            </UiMenu>
          </td>
        </tr>
      </tbody>
    </table>

    <ConfigDialog
      :open="adding"
      :title="t('config.statuses.addTitle')"
      :submit-label="t('common.add')"
      :busy="addAction.busy.value"
      :error="addAction.error.value"
      @submit="add"
      @close="adding = false"
    >
      <UiInput
        v-model="newName"
        data-part="status-name"
        :label="t('config.name.label')"
        required
        :error="nameError"
      />
      <UiSelect
        v-model="newCategory"
        :label="t('config.statuses.categoryLabel')"
        :options="CATEGORY_ORDER.map((category) => ({ value: category, label: t(`tickets.category.${category}`) }))"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="renaming !== undefined"
      :title="t('config.statuses.renameTitle', { status: renaming?.name ?? '' })"
      :submit-label="t('common.save')"
      :busy="renameAction.busy.value"
      :error="renameAction.error.value"
      @submit="rename"
      @close="renaming = undefined"
    >
      <UiInput
        v-model="renameDraft"
        :label="t('config.name.label')"
        required
        :error="renameError"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="archiving !== undefined"
      :title="t('config.statuses.archiveTitle', { status: archiving?.name ?? '' })"
      :submit-label="t('config.statuses.archiveSubmit')"
      :busy="archiveAction.busy.value"
      :error="archiveAction.error.value"
      @submit="archive"
      @close="archiving = undefined"
    >
      <p>{{ t('config.statuses.archiveText') }}</p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.panel {
  display: grid;
  gap: var(--space-4);
}


.panel__notice {
  padding: var(--space-2) var(--space-3);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
  font-weight: 600;
}

.statuses__menu-col {
  width: 4rem; /* one «⋯» per row: the name and its details keep the room */
}

.statuses__menu {
  text-align: end;
}

/* The seal row heads its category inside the one table: the seal and its word large, the count beside it. */
.statuses__seal-row th {
  padding: var(--space-3) var(--space-3) var(--space-2);
  text-transform: none;
  letter-spacing: 0;
  background: var(--color-surface);
}

.statuses__group + .statuses__group .statuses__seal-row th {
  border-top: 1px solid var(--color-line);
}

.statuses__seal {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.statuses__seal :deep(.seal__word) {
  font-family: var(--font-title);
  font-size: var(--text-md);
  font-weight: 800;
  color: var(--color-ink);
}

.statuses__count {
  font-size: var(--text-sm);
  font-weight: 400;
}

.statuses__empty :deep(.state) {
  padding: var(--space-1) 0;
}

.statuses__dots {
  font-size: var(--text-lg);
  font-weight: 700;
  line-height: 1;
}

/* The menu opens under its button, against the end of the row, as wide as its longest action. */
.statuses :deep(.statuses__panel) {
  inset-inline: auto 0;
  min-width: 14rem;
  padding: var(--space-1);
  text-align: start;
}

.statuses__items {
  display: grid;
  gap: var(--space-1);
}

.statuses__items :deep(.btn) {
  justify-content: flex-start;
  width: 100%;
}

@media (max-width: 47.99rem) {
  .statuses__seal-row th {
    display: block;
  }

  .statuses__menu {
    text-align: start;
  }
}
</style>
