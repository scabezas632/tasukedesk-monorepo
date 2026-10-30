<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Tag, TagColor } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { MAX_TAG_NAME_LENGTH, TAG_COLORS, catalogRows, cleanTagName, tagHolding } from '../../utils/tags';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import TagChips from '../tags/TagChips.vue';
import ConfigDialog from './ConfigDialog.vue';
import ConfigPageAction from './ConfigPageAction.vue';

/**
 * The tag catalog of the product (ADR-0091 §1), for its administrator: the active tags by name, then the archived ones. A tag is created, renamed, recolored (a color of the fixed palette,
 * or none), archived (never deleted: tickets and companies keep it, marked) and restored. A name is unique among every tag, archived ones included: when the API answers `TAG_NAME_TAKEN`
 * and the holder in this catalog is archived, the dialog offers to restore it instead. The API decides; its refusals are said in words.
 */
const props = defineProps<{ productId: string; tags: readonly Tag[]; submit: SubmitAction }>();
const { t } = useI18n();

const rows = computed(() => catalogRows(props.tags));
const NO_COLOR = '';
const colorOptions = computed(() => [{ value: NO_COLOR, label: t('config.tags.colors.none') }, ...TAG_COLORS.map((color) => ({ value: color, label: t(`config.tags.colors.${color}`) }))]);
const colorOf = (value: string): TagColor | null => TAG_COLORS.find((color) => color === value) ?? null;
const fieldError = (reason: 'EMPTY' | 'TOO_LONG'): string => (reason === 'EMPTY' ? t('config.name.empty') : t('config.tags.nameTooLong', { max: MAX_TAG_NAME_LENGTH }));
const view = (tag: Tag) => [{ id: tag.id, name: tag.name, color: tag.color, archived: tag.archived }];

// Creating; a taken name held by an archived tag offers restoring it.
const adding = ref(false);
const addAction = useDialogAction(props.submit);
const newName = ref('');
const newColor = ref(NO_COLOR);
const addError = ref<string>();
const takenBy = ref<Tag>();
function openAdd(): void {
  newName.value = '';
  newColor.value = NO_COLOR;
  addError.value = undefined;
  takenBy.value = undefined;
  addAction.reset();
  adding.value = true;
}
async function add(): Promise<void> {
  const name = cleanTagName(newName.value);
  if (!name.ok) return void (addError.value = fieldError(name.reason));
  addError.value = undefined;
  takenBy.value = undefined;
  if (await addAction.run({ kind: 'tag.add', productId: props.productId, name: name.value, color: colorOf(newColor.value) })) return void (adding.value = false);
  const holder = addAction.error.value === 'TAG_NAME_TAKEN' ? tagHolding(props.tags, name.value) : undefined;
  if (holder?.archived === true) {
    takenBy.value = holder;
    addAction.reset();
  }
}
// The offer belongs to the name that was refused: another name takes it away.
watch(newName, () => void (takenBy.value = undefined));
async function restoreTaken(): Promise<void> {
  const holder = takenBy.value;
  if (holder !== undefined && (await addAction.run({ kind: 'tag.restore', tagId: holder.id }))) adding.value = false;
}

// Editing the name and the color in one dialog: only what changed is sent, the name first.
const editing = ref<Tag>();
const editAction = useDialogAction(props.submit);
const editName = ref('');
const editColor = ref(NO_COLOR);
const editError = ref<string>();
function openEdit(tag: Tag): void {
  editing.value = tag;
  editName.value = tag.name;
  editColor.value = tag.color ?? NO_COLOR;
  editError.value = undefined;
  editAction.reset();
}
async function edit(): Promise<void> {
  const tag = editing.value;
  if (tag === undefined) return;
  const name = cleanTagName(editName.value);
  if (!name.ok) return void (editError.value = fieldError(name.reason));
  editError.value = undefined;
  const color = colorOf(editColor.value);
  if (name.value !== tag.name && !(await editAction.run({ kind: 'tag.rename', tagId: tag.id, name: name.value }))) return;
  if (color !== tag.color && !(await editAction.run({ kind: 'tag.recolor', tagId: tag.id, color }))) return;
  editing.value = undefined;
}

// Archiving and restoring.
const archiving = ref<Tag>();
const archiveAction = useDialogAction(props.submit);
function openArchive(tag: Tag): void {
  archiving.value = tag;
  archiveAction.reset();
}
async function archive(): Promise<void> {
  const tag = archiving.value;
  if (tag !== undefined && (await archiveAction.run({ kind: 'tag.archive', tagId: tag.id }))) archiving.value = undefined;
}
const restoring = ref<Tag>();
const restoreAction = useDialogAction(props.submit);
function openRestore(tag: Tag): void {
  restoring.value = tag;
  restoreAction.reset();
}
async function restore(): Promise<void> {
  const tag = restoring.value;
  if (tag !== undefined && (await restoreAction.run({ kind: 'tag.restore', tagId: tag.id }))) restoring.value = undefined;
}
</script>

<template>
  <div class="panel">
    <div class="panel__bar">
      <ConfigPageAction>
        <UiButton
          data-part="new-tag"
          @click="openAdd()"
        >
          {{ t('config.tags.add') }}
        </UiButton>
      </ConfigPageAction>
    </div>

    <UiState
      v-if="rows.length === 0"
      kind="empty"
      :title="t('config.tags.empty.title')"
      :description="t('config.tags.empty.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('config.tags.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('config.tags.columns.tag') }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="cfg-table__narrow"
          >
            {{ t('config.tags.columns.state') }}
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
          v-for="tag in rows"
          :key="tag.id"
          role="row"
        >
          <td
            role="cell"
            :data-label="t('config.tags.columns.tag')"
          >
            <TagChips
              :tags="view(tag)"
              :label="t('config.tags.columns.tag')"
            />
          </td>
          <td
            role="cell"
            :data-label="t('config.tags.columns.state')"
          >
            <span
              v-if="tag.archived"
              class="cfg-tag cfg-tag--archived"
              data-part="state"
            >{{ t('config.archived') }}</span>
            <span
              v-else
              data-part="state"
            >{{ t('config.tags.active') }}</span>
          </td>
          <td
            role="cell"
            :data-label="t('config.actions')"
          >
            <div class="cfg-actions">
              <template v-if="!tag.archived">
                <UiButton
                  variant="quiet"
                  data-part="edit"
                  @click="openEdit(tag)"
                >
                  {{ t('config.tags.edit') }}
                </UiButton>
                <UiMenu
                  :label="t('config.moreActionsOf', { name: tag.name })"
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
                        variant="quiet"
                        data-part="archive"
                        @click="choose(() => openArchive(tag))"
                      >
                        {{ t('config.tags.archive') }}
                      </UiButton>
                    </div>
                  </template>
                </UiMenu>
              </template>
              <UiButton
                v-else
                variant="quiet"
                data-part="restore"
                @click="openRestore(tag)"
              >
                {{ t('config.tags.restore') }}
              </UiButton>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <ConfigDialog
      :open="adding"
      :title="t('config.tags.addTitle')"
      :submit-label="t('common.add')"
      :busy="addAction.busy.value"
      :disabled="takenBy !== undefined"
      :error="addAction.error.value"
      @submit="add"
      @close="adding = false"
    >
      <UiInput
        v-model="newName"
        :label="t('config.name.label')"
        :hint="t('tags.noPersonalData')"
        required
        :error="addError"
      />
      <UiSelect
        v-model="newColor"
        :label="t('config.tags.color')"
        :options="colorOptions"
      />
      <div
        v-if="takenBy !== undefined"
        class="panel__offer"
        data-part="restore-offer"
      >
        <p>{{ t('tags.restoreOffer', { name: takenBy.name }) }}</p>
        <UiButton
          variant="secondary"
          data-part="restore-tag"
          :busy="addAction.busy.value"
          @click="restoreTaken"
        >
          {{ t('config.tags.restoreSubmit') }}
        </UiButton>
      </div>
    </ConfigDialog>

    <ConfigDialog
      :open="editing !== undefined"
      :title="t('config.tags.editTitle', { tag: editing?.name ?? '' })"
      :submit-label="t('common.save')"
      :busy="editAction.busy.value"
      :error="editAction.error.value"
      @submit="edit"
      @close="editing = undefined"
    >
      <UiInput
        v-model="editName"
        :label="t('config.name.label')"
        :hint="t('tags.noPersonalData')"
        required
        :error="editError"
      />
      <UiSelect
        v-model="editColor"
        :label="t('config.tags.color')"
        :options="colorOptions"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="archiving !== undefined"
      :title="t('config.tags.archiveTitle', { tag: archiving?.name ?? '' })"
      :submit-label="t('config.tags.archiveSubmit')"
      :busy="archiveAction.busy.value"
      :error="archiveAction.error.value"
      @submit="archive"
      @close="archiving = undefined"
    >
      <p>{{ t('config.tags.archiveText') }}</p>
    </ConfigDialog>

    <ConfigDialog
      :open="restoring !== undefined"
      :title="t('config.tags.restoreTitle', { tag: restoring?.name ?? '' })"
      :submit-label="t('config.tags.restoreSubmit')"
      :busy="restoreAction.busy.value"
      :error="restoreAction.error.value"
      @submit="restore"
      @close="restoring = undefined"
    >
      <p>{{ t('config.tags.restoreText') }}</p>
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
  justify-content: flex-end;
}

.panel__offer {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.panel__offer p {
  margin: 0;
}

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
</style>
