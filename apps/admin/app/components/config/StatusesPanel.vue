<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Status, StatusCategory } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemMessageKey } from '../../utils/problem';
import { CATEGORY_ORDER, cleanName, statusActions, statusGroups } from '../../utils/product-config';
import StatusSeal from '../tickets/StatusSeal.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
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
    <div class="panel__bar">
      <UiButton
        data-part="new-status"
        @click="openAdd"
      >
        {{ t('config.statuses.add') }}
      </UiButton>
    </div>

    <p
      v-if="notice"
      class="panel__notice"
      role="alert"
      data-part="notice"
    >
      {{ t(problemMessageKey(notice, (key) => te(key))) }}
    </p>

    <section
      v-for="group in groups"
      :key="group.category"
      class="group"
      :data-category="group.category"
    >
      <h2>
        <StatusSeal
          :category="group.category"
          :name="t(`tickets.category.${group.category}`)"
        />
        <span class="cfg-muted group__count">{{ group.statuses.length }}</span>
      </h2>
      <p
        v-if="group.statuses.length === 0"
        class="cfg-muted"
      >
        {{ t('config.statuses.categoryEmpty') }}
      </p>
      <table
        v-else
        class="cfg-table"
        role="table"
        :aria-label="t('config.statuses.table', { category: t(`tickets.category.${group.category}`) })"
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
              class="cfg-table__actions"
            >
              {{ t('config.actions') }}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          <tr
            role="row"
            v-for="status in group.statuses"
            :key="status.id"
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
            <td role="cell" :data-label="t('config.actions')">
              <div class="cfg-actions">
                <UiButton
                  v-if="actions(status).makeDefault"
                  variant="secondary"
                  data-part="make-default"
                  :busy="defaulting.busy.value"
                  @click="makeDefault(status)"
                >
                  {{ t('config.statuses.makeDefault') }}
                </UiButton>
                <UiButton
                  v-if="actions(status).rename"
                  variant="quiet"
                  data-part="rename"
                  @click="openRename(status)"
                >
                  {{ t('config.statuses.rename') }}
                </UiButton>
                <UiButton
                  v-if="actions(status).archive"
                  variant="quiet"
                  data-part="archive"
                  @click="openArchive(status)"
                >
                  {{ t('config.statuses.archive') }}
                </UiButton>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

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
        :maxlength="100"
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
        :maxlength="100"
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

.panel__bar {
  display: flex;
  justify-content: flex-end;
}

.panel__notice {
  padding: var(--space-2) var(--space-3);
  background: var(--blocked-bg) var(--hatch);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  font-weight: 600;
}

.group {
  display: grid;
  gap: var(--space-2);
}

.group h2 {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.group h2 :deep(.seal__word) {
  font-family: var(--font-title);
  font-size: var(--text-md);
  font-weight: 800;
  color: var(--color-ink);
}

.group__count {
  margin-inline-start: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 400;
}
</style>
