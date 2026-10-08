<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Status } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { problemCode } from '../../utils/problem';
import { compareVersions, edgesOf } from '../../utils/workflow-editor';
import type { Edge } from '../../utils/workflow-editor';
import type { WorkflowStore } from '../../utils/workflow-store';
import UiButton from '../ui/UiButton.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import WorkflowGrid from './WorkflowGrid.vue';

/**
 * Any two published versions on one grid, or one version read alone. The versions are read when chosen (and kept by the store), the rows keep the order of the statuses whichever versions are
 * compared, so only what changed moves. Superseded versions are as readable as the current one.
 */
const props = defineProps<{ store: WorkflowStore; statuses: readonly Status[]; lookup: Lookup; left: string; right: string }>();
const emit = defineEmits<{ 'update:left': [value: string]; 'update:right': [value: string] }>();
const { t } = useI18n();

const options = computed(() =>
  props.store.state.versions.map((version) => ({
    value: String(version.number),
    label: `${t('config.workflow.versions.version', { number: version.number })}${version.number === props.store.state.currentNumber ? ` · ${t('config.workflow.versions.current')}` : ''}`,
  })),
);

const edges = ref<{ left: Edge[] | undefined; right: Edge[] | undefined }>({ left: undefined, right: undefined });
const loading = ref(false);
const failure = ref<string>();
let generation = 0;

async function read(value: string): Promise<Edge[] | undefined> {
  return value === '' ? undefined : edgesOf(await props.store.readVersion(Number(value)));
}
async function load(): Promise<void> {
  const mine = ++generation;
  if (props.left === '') {
    edges.value = { left: undefined, right: undefined };
    loading.value = false; // a read still in flight is dropped (the generation moved on), so it can no longer say it is done
    failure.value = undefined;
    return;
  }
  loading.value = true;
  failure.value = undefined;
  try {
    const [left, right] = await Promise.all([read(props.left), read(props.right)]);
    if (mine === generation) edges.value = { left, right };
  } catch (error) {
    if (mine === generation) failure.value = problemCode(error);
  } finally {
    if (mine === generation) loading.value = false;
  }
}
watch(() => [props.left, props.right], load, { immediate: true });

const rows = computed(() => (edges.value.left === undefined ? [] : compareVersions(edges.value.left, edges.value.right ?? [], props.statuses)));
const comparing = computed(() => props.right !== '' && edges.value.right !== undefined);
const label = (value: string): string => t('config.workflow.compare.version', { number: value });
</script>

<template>
  <div class="compare">
    <div class="compare__pick">
      <UiSelect
        data-part="left"
        :model-value="left"
        :label="t('config.workflow.compare.left')"
        :options="options"
        @update:model-value="(value) => emit('update:left', value)"
      />
      <UiSelect
        data-part="right"
        :model-value="right"
        :label="t('config.workflow.compare.right')"
        :placeholder="t('config.workflow.compare.rightNone')"
        :options="options"
        @update:model-value="(value) => emit('update:right', value)"
      />
    </div>
    <UiState
      v-if="failure"
      kind="error"
      :code="failure"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          @click="load"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <UiState
      v-else-if="loading"
      kind="loading"
      :title="t('config.workflow.compare.loading')"
    />
    <WorkflowGrid
      v-else-if="edges.left !== undefined"
      :rows="rows"
      :lookup="lookup"
      :left-label="label(left)"
      v-bind="comparing ? { rightLabel: label(right) } : {}"
    />
  </div>
</template>

<style scoped>
.compare {
  display: grid;
  grid-template-columns: minmax(0, 1fr); /* a wide table never widens the page */
  gap: var(--space-4);
}

.compare__pick {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: var(--space-3);
  max-width: 40rem;
}
</style>
