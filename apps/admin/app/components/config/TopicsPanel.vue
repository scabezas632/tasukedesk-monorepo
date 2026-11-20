<script setup lang="ts">
import { computed, ref } from 'vue';
import type { CustomFieldCatalog, Topic, TopicUsages } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { cleanName } from '../../utils/product-config';
import { MAX_TOPIC_DEPTH, RECOMMENDED_TOPIC_DEPTH, moveTargets, topicPath, topicRows } from '../../utils/topic-tree';
import type { TopicRow } from '../../utils/topic-tree';
import UiButton from '../ui/UiButton.vue';
import UiMenu from '../ui/UiMenu.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import ConfigDialog from './ConfigDialog.vue';
import TopicDeleteDialog from './TopicDeleteDialog.vue';

/**
 * The topics of the product as a tree of up to three levels (ADR-0042): each topic under its parent, indented by its level, active ones first. A topic gets subtopics, is renamed,
 * moved with its subtree, archived and restored, and deleted when no ticket has it and it has no subtopics (ADR-0115 §2: the dialog reads where it is used first). The panel only
 * offers what can work (no fourth level, no archiving over active subtopics); the API decides, and its refusals are said in words.
 */
const props = defineProps<{ productId: string; topics: readonly Topic[]; submit: SubmitAction; loadUsages: (topicId: string) => Promise<TopicUsages>; fieldCatalog?: CustomFieldCatalog }>();
const { t } = useI18n();

/** ADR-0118 §9: the rules a topic fixes itself for the active custom fields, in form order, read-only («Formulario» changes them); empty when it fixes none. */
function fieldRulesOf(topicId: string): string {
  const catalog = props.fieldCatalog;
  if (catalog === undefined) return '';
  const rules = catalog.fields
    .filter((field) => !field.archived)
    .flatMap((field) => {
      const fixed = catalog.topicRules.find((rule) => rule.topicId === topicId && rule.fieldId === field.id);
      return fixed === undefined ? [] : [t('config.topics.fieldRule', { field: field.label, rule: t(`config.formFields.rules.${fixed.rule}.name`) })];
    });
  return rules.length === 0 ? '' : t('config.topics.fieldRules', { rules: rules.join(', ') });
}

const rows = computed(() => topicRows(props.topics));
const pathText = (row: TopicRow): string => row.path.join(t('common.pathSeparator'));
const fieldError = (reason: 'EMPTY' | 'TOO_LONG'): string => t(reason === 'EMPTY' ? 'config.name.empty' : 'config.name.tooLong');

// Adding, as a main topic or under a parent.
const adding = ref(false);
const addParent = ref<TopicRow>();
const addAction = useDialogAction(props.submit);
const newName = ref('');
const addError = ref<string>();
const addTitle = computed(() => (addParent.value === undefined ? t('config.topics.addTitle') : t('config.topics.addChildTitle', { topic: addParent.value.topic.name })));
function openAdd(parent?: TopicRow): void {
  addParent.value = parent;
  newName.value = '';
  addError.value = undefined;
  addAction.reset();
  adding.value = true;
}
async function add(): Promise<void> {
  const name = cleanName(newName.value);
  if (!name.ok) return void (addError.value = fieldError(name.reason));
  addError.value = undefined;
  const parent = addParent.value;
  const action = parent === undefined ? { kind: 'topic.add' as const, productId: props.productId, name: name.value } : { kind: 'topic.add' as const, productId: props.productId, name: name.value, parentTopicId: parent.topic.id };
  if (await addAction.run(action)) adding.value = false;
}

// Renaming.
const renaming = ref<Topic>();
const renameAction = useDialogAction(props.submit);
const renameDraft = ref('');
const renameError = ref<string>();
function openRename(topic: Topic): void {
  renaming.value = topic;
  renameDraft.value = topic.name;
  renameError.value = undefined;
  renameAction.reset();
}
async function rename(): Promise<void> {
  const topic = renaming.value;
  if (topic === undefined) return;
  const name = cleanName(renameDraft.value);
  if (!name.ok) return void (renameError.value = fieldError(name.reason));
  renameError.value = undefined;
  if (name.value === topic.name) return void (renaming.value = undefined);
  if (await renameAction.run({ kind: 'topic.rename', topicId: topic.id, name: name.value })) renaming.value = undefined;
}

// Moving, with its subtree: under a parent that keeps every level within three, or to the root ('' in the select).
const moving = ref<Topic>();
const moveAction = useDialogAction(props.submit);
const moveTo = ref('');
const moveOptions = computed(() => {
  const topic = moving.value;
  if (topic === undefined) return [];
  const root = topic.parentTopicId === null ? [] : [{ value: '', label: t('config.topics.moveRoot') }];
  const targets = moveTargets(props.topics, topic.id).map((target) => ({ value: target.id, label: (topicPath(props.topics, target.id) ?? [target.name]).join(t('common.pathSeparator')) }));
  return [...root, ...targets];
});
function openMove(topic: Topic): void {
  moving.value = topic;
  moveAction.reset();
  moveTo.value = moveOptions.value[0]?.value ?? '';
}
async function move(): Promise<void> {
  const topic = moving.value;
  if (topic === undefined || moveOptions.value.length === 0) return;
  if (await moveAction.run({ kind: 'topic.move', topicId: topic.id, parentTopicId: moveTo.value === '' ? null : moveTo.value })) moving.value = undefined;
}

// Archiving: a topic with active subtopics is not archived, and the dialog says so before anything is sent.
const archiving = ref<TopicRow>();
const archiveAction = useDialogAction(props.submit);
function openArchive(row: TopicRow): void {
  archiving.value = row;
  archiveAction.reset();
}
async function archive(): Promise<void> {
  const row = archiving.value;
  if (row === undefined || row.activeChildren > 0) return;
  if (await archiveAction.run({ kind: 'topic.archive', topicId: row.topic.id })) archiving.value = undefined;
}

// Deleting (ADR-0115 §2): a topic that tickets have can be archived instead, from the same dialog.
const deleting = ref<Topic>();
function archiveInstead(topic: Topic): void {
  deleting.value = undefined;
  const row = rows.value.find((candidate) => candidate.topic.id === topic.id);
  if (row !== undefined) openArchive(row);
}

// Restoring.
const restoring = ref<Topic>();
const restoreAction = useDialogAction(props.submit);
function openRestore(topic: Topic): void {
  restoring.value = topic;
  restoreAction.reset();
}
async function restore(): Promise<void> {
  const topic = restoring.value;
  if (topic === undefined) return;
  if (await restoreAction.run({ kind: 'topic.restore', topicId: topic.id })) restoring.value = undefined;
}
</script>

<template>
  <div class="panel">
    <div class="panel__bar">
      <p
        class="panel__hint cfg-muted"
        data-part="recommendation"
      >
        {{ t('config.topics.recommendation') }}
      </p>
      <p
        v-if="fieldCatalog && fieldCatalog.fields.length > 0"
        class="panel__hint cfg-muted"
        data-part="form-notice"
      >
        {{ t('config.topics.formNotice') }}
        <NuxtLink
          class="panel__link"
          to="/product/form"
        >
          {{ t('config.topics.formLink') }}
        </NuxtLink>
      </p>
      <ConfigPageAction>
        <UiButton
          data-part="new-topic"
          @click="openAdd()"
        >
          {{ t('config.topics.add') }}
        </UiButton>
      </ConfigPageAction>
    </div>

    <UiState
      v-if="rows.length === 0"
      kind="empty"
      :title="t('config.topics.empty.title')"
      :description="t('config.topics.empty.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('config.topics.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">
            {{ t('config.topics.columns.topic') }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="cfg-table__narrow"
          >
            {{ t('config.topics.columns.state') }}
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
          v-for="row in rows"
          :key="row.topic.id"
        >
          <td role="cell" :data-label="t('config.topics.columns.topic')">
            <span
              class="topic"
              :class="`topic--depth-${row.depth}`"
              data-part="topic"
              :data-depth="row.depth"
            >
              <span
                class="topic__branch"
                aria-hidden="true"
              />
              <span
                class="cfg-strong"
                data-part="name"
                aria-hidden="true"
              >{{ row.topic.name }}</span>
              <span
                class="sr-only"
                data-part="path"
              >{{ pathText(row) }}</span>
            </span>
            <span
              v-if="fieldRulesOf(row.topic.id)"
              class="topic__fields"
              data-part="topic-field-rules"
            >{{ fieldRulesOf(row.topic.id) }}</span>
          </td>
          <td role="cell" :data-label="t('config.topics.columns.state')">
            <span
              v-if="row.topic.archived"
              class="cfg-tag cfg-tag--archived"
              data-part="state"
            >{{ t('config.archived') }}</span>
            <span
              v-else
              data-part="state"
            >{{ t('config.topics.active') }}</span>
          </td>
          <td role="cell" :data-label="t('config.actions')">
            <div class="cfg-actions">
              <!-- Adding a subtopic is what builds the tree, so it stays in sight; a third-level topic, which takes none, keeps renaming in sight instead. Archiving goes last. -->
              <template v-if="!row.topic.archived">
                <UiButton
                  v-if="row.depth < MAX_TOPIC_DEPTH"
                  variant="quiet"
                  data-part="add-child"
                  @click="openAdd(row)"
                >
                  {{ t('config.topics.addChild') }}
                </UiButton>
                <UiButton
                  v-else
                  variant="quiet"
                  data-part="rename"
                  @click="openRename(row.topic)"
                >
                  {{ t('config.topics.rename') }}
                </UiButton>
                <UiMenu
                  :label="t('config.moreActionsOf', { name: row.topic.name })"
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
                        v-if="row.depth < MAX_TOPIC_DEPTH"
                        variant="quiet"
                        data-part="rename"
                        @click="choose(() => openRename(row.topic))"
                      >
                        {{ t('config.topics.rename') }}
                      </UiButton>
                      <UiButton
                        variant="quiet"
                        data-part="move"
                        @click="choose(() => openMove(row.topic))"
                      >
                        {{ t('config.topics.move') }}
                      </UiButton>
                      <UiButton
                        variant="quiet"
                        data-part="archive"
                        @click="choose(() => openArchive(row))"
                      >
                        {{ t('config.topics.archive') }}
                      </UiButton>
                      <UiButton
                        variant="quiet"
                        data-part="delete"
                        @click="choose(() => (deleting = row.topic))"
                      >
                        {{ t('config.topics.delete') }}
                      </UiButton>
                    </div>
                  </template>
                </UiMenu>
              </template>
              <template v-else>
                <UiButton
                  variant="quiet"
                  data-part="restore"
                  @click="openRestore(row.topic)"
                >
                  {{ t('config.topics.restore') }}
                </UiButton>
                <UiButton
                  variant="quiet"
                  data-part="delete"
                  @click="deleting = row.topic"
                >
                  {{ t('config.topics.delete') }}
                </UiButton>
              </template>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <ConfigDialog
      :open="adding"
      :title="addTitle"
      :submit-label="t('common.add')"
      :busy="addAction.busy.value"
      :error="addAction.error.value"
      @submit="add"
      @close="adding = false"
    >
      <p
        v-if="addParent !== undefined && addParent.depth + 1 > RECOMMENDED_TOPIC_DEPTH"
        class="cfg-muted"
        data-part="third-level"
      >
        {{ t('config.topics.thirdLevel') }}
      </p>
      <UiInput
        v-model="newName"
        :label="t('config.name.label')"
        required
        :error="addError"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="renaming !== undefined"
      :title="t('config.topics.renameTitle', { topic: renaming?.name ?? '' })"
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
      :open="moving !== undefined"
      :title="t('config.topics.moveTitle', { topic: moving?.name ?? '' })"
      :submit-label="t('config.topics.moveSubmit')"
      :busy="moveAction.busy.value"
      :disabled="moveOptions.length === 0"
      :error="moveAction.error.value"
      @submit="move"
      @close="moving = undefined"
    >
      <template v-if="moveOptions.length > 0">
        <p>{{ t('config.topics.moveText') }}</p>
        <UiSelect
          v-model="moveTo"
          :label="t('config.topics.moveLabel')"
          :options="moveOptions"
        />
      </template>
      <p
        v-else
        data-part="move-nowhere"
      >
        {{ t('config.topics.moveNowhere') }}
      </p>
    </ConfigDialog>

    <ConfigDialog
      :open="archiving !== undefined"
      :title="t('config.topics.archiveTitle', { topic: archiving?.topic.name ?? '' })"
      :submit-label="t('config.topics.archiveSubmit')"
      :busy="archiveAction.busy.value"
      :disabled="(archiving?.activeChildren ?? 0) > 0"
      :error="archiveAction.error.value"
      @submit="archive"
      @close="archiving = undefined"
    >
      <p>{{ t('config.topics.archiveText') }}</p>
      <UiNotice
        v-if="(archiving?.activeChildren ?? 0) > 0"
        tone="error"
        data-part="active-children"
      >
        {{ t('config.topics.activeChildren', { count: archiving?.activeChildren ?? 0 }) }}
      </UiNotice>
    </ConfigDialog>

    <TopicDeleteDialog
      :topic="deleting"
      :load-usages="loadUsages"
      :submit="submit"
      @close="deleting = undefined"
      @archive="archiveInstead"
    />

    <ConfigDialog
      :open="restoring !== undefined"
      :title="t('config.topics.restoreTitle', { topic: restoring?.name ?? '' })"
      :submit-label="t('config.topics.restoreSubmit')"
      :busy="restoreAction.busy.value"
      :error="restoreAction.error.value"
      @submit="restore"
      @close="restoring = undefined"
    >
      <p>{{ t('config.topics.restoreText') }}</p>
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

.panel__hint {
  flex: 1 1 18rem;
  margin: 0;
  font-size: var(--text-sm);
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

/* A subtopic hangs from its parent: indented one step per level, with a short branch so the level is seen, not only spaced. */
.topic {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-2);
}

.topic--depth-2 {
  padding-inline-start: var(--space-4);
}

.topic--depth-3 {
  padding-inline-start: var(--space-6);
}

.topic__branch {
  display: none;
}

/* The field rules the topic fixes, under its name and at its indent, in muted ink: read here, changed on «Formulario». */
.topic__fields {
  display: block;
  padding-inline-start: var(--space-5);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.panel__link {
  color: var(--color-action-text);
}

.topic--depth-2 .topic__branch,
.topic--depth-3 .topic__branch {
  display: inline-block;
  width: var(--space-3);
  height: var(--space-2);
  border-block-end: 1px solid var(--color-line-strong);
  border-inline-start: 1px solid var(--color-line-strong);
}
</style>
