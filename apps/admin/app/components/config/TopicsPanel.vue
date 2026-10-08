<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Topic } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { cleanName } from '../../utils/product-config';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiState from '../ui/UiState.vue';
import ConfigDialog from './ConfigDialog.vue';

/** The topics of the product: a flat list, the archived ones last and marked. A topic is renamed or archived (never deleted: tickets keep pointing at it); an archived one admits no change. */
const props = defineProps<{ productId: string; topics: readonly Topic[]; submit: SubmitAction }>();
const { t } = useI18n();

const rows = computed(() => {
  const byName = (a: Topic, b: Topic): number => a.name.localeCompare(b.name);
  return [...props.topics.filter((topic) => !topic.archived).sort(byName), ...props.topics.filter((topic) => topic.archived).sort(byName)];
});
const fieldError = (reason: 'EMPTY' | 'TOO_LONG'): string => t(reason === 'EMPTY' ? 'config.name.empty' : 'config.name.tooLong');

// Adding.
const adding = ref(false);
const addAction = useDialogAction(props.submit);
const newName = ref('');
const addError = ref<string>();
function openAdd(): void {
  newName.value = '';
  addError.value = undefined;
  addAction.reset();
  adding.value = true;
}
async function add(): Promise<void> {
  const name = cleanName(newName.value);
  if (!name.ok) return void (addError.value = fieldError(name.reason));
  addError.value = undefined;
  if (await addAction.run({ kind: 'topic.add', productId: props.productId, name: name.value })) adding.value = false;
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

// Archiving.
const archiving = ref<Topic>();
const archiveAction = useDialogAction(props.submit);
function openArchive(topic: Topic): void {
  archiving.value = topic;
  archiveAction.reset();
}
async function archive(): Promise<void> {
  const topic = archiving.value;
  if (topic === undefined) return;
  if (await archiveAction.run({ kind: 'topic.archive', topicId: topic.id })) archiving.value = undefined;
}
</script>

<template>
  <div class="panel">
    <div class="panel__bar">
      <UiButton
        data-part="new-topic"
        @click="openAdd"
      >
        {{ t('config.topics.add') }}
      </UiButton>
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
          v-for="topic in rows"
          :key="topic.id"
        >
          <td role="cell" :data-label="t('config.topics.columns.topic')">
            <span
              class="cfg-strong"
              data-part="name"
            >{{ topic.name }}</span>
          </td>
          <td role="cell" :data-label="t('config.topics.columns.state')">
            <span
              v-if="topic.archived"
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
              <UiButton
                v-if="!topic.archived"
                variant="quiet"
                data-part="rename"
                @click="openRename(topic)"
              >
                {{ t('config.topics.rename') }}
              </UiButton>
              <UiButton
                v-if="!topic.archived"
                variant="quiet"
                data-part="archive"
                @click="openArchive(topic)"
              >
                {{ t('config.topics.archive') }}
              </UiButton>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <ConfigDialog
      :open="adding"
      :title="t('config.topics.addTitle')"
      :submit-label="t('common.add')"
      :busy="addAction.busy.value"
      :error="addAction.error.value"
      @submit="add"
      @close="adding = false"
    >
      <UiInput
        v-model="newName"
        :label="t('config.name.label')"
        :maxlength="100"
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
        :maxlength="100"
        required
        :error="renameError"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="archiving !== undefined"
      :title="t('config.topics.archiveTitle', { topic: archiving?.name ?? '' })"
      :submit-label="t('config.topics.archiveSubmit')"
      :busy="archiveAction.busy.value"
      :error="archiveAction.error.value"
      @submit="archive"
      @close="archiving = undefined"
    >
      <p>{{ t('config.topics.archiveText') }}</p>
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
</style>
