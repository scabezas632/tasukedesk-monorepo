<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { Status, Team } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { problemCode } from '../../utils/problem';
import type { WorkflowStore } from '../../utils/workflow-store';
import type { SubmitAction } from '../../composables/useDialogAction';
import type { WorkflowCanvasLayoutStore } from '../../composables/useWorkflowCanvasLayout';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';
import UiTabs from '../ui/UiTabs.vue';
import TicketMigrationDialog from './TicketMigrationDialog.vue';
import TicketMigrationProgress from './TicketMigrationProgress.vue';
import WorkflowCompare from './WorkflowCompare.vue';
import WorkflowEditor from './WorkflowEditor.vue';
import WorkflowVersions from './WorkflowVersions.vue';

/**
 * The workflow of the product in three views: the versions it has had, the editor of the next one, and the comparison of any two. When the API says someone else published first, the editor opens on the
 * conflict. It also carries the pass of the tickets to the current version (ADR-0142): the dialog that asks for the destinations, opened after publishing or from the versions list, and the progress
 * of the pass, read again while it runs.
 */
const props = defineProps<{
  store: WorkflowStore;
  statuses: readonly Status[];
  teams: readonly Team[];
  lookup: Lookup;
  layout: WorkflowCanvasLayoutStore;
  /** The catalogue actions of the canvas (ADR-0093 §4): the product, its default NEW status and the configuration submit, which reads the configuration again. */
  productId: string;
  defaultNewStatusId: string;
  submit: SubmitAction;
}>();
const { t } = useI18n();

const tab = ref('versions');
const left = ref('');
const right = ref('');
const tabs = [
  { id: 'versions', label: t('config.workflow.tabs.versions') },
  { id: 'edit', label: t('config.workflow.tabs.edit') },
  { id: 'compare', label: t('config.workflow.tabs.compare') },
];

/** The two versions the comparison starts with: the one before the current and the current. */
function defaults(): void {
  const current = props.store.state.currentNumber;
  if (current === undefined) return;
  right.value = String(current);
  left.value = String(Math.max(1, current - 1));
}
function read(number: number): void {
  left.value = String(number);
  right.value = '';
  tab.value = 'compare';
}
function compare(number: number): void {
  left.value = String(number);
  right.value = String(props.store.state.currentNumber ?? number);
  tab.value = 'compare';
}
const migration = computed(() => props.store.migration);
// What is left to pass is read once the workflow is, and again for another product's store; the pass of the old one stops being read.
watch(
  [() => props.store, () => props.store.state.status] as const,
  ([store, status], [previous]) => {
    if (previous !== undefined && previous !== store) previous.migration.stop();
    if (status === 'ready') void store.migration.refresh();
  },
  { immediate: true },
);
onBeforeUnmount(() => props.store.migration.stop());
// Another store means another product: nothing of the old one's tab or comparison carries over.
watch(
  () => props.store,
  () => {
    tab.value = 'versions';
    left.value = '';
    right.value = '';
  },
);
watch(tab, (next) => {
  if (next === 'compare' && left.value === '') defaults();
});
watch(
  () => props.store.state.conflict,
  (conflict) => {
    if (conflict !== undefined) tab.value = 'edit';
  },
);
</script>

<template>
  <UiState
    v-if="store.state.status === 'idle' || store.state.status === 'loading'"
    kind="loading"
    :title="t('config.loading')"
  />
  <UiState
    v-else-if="store.state.status === 'error'"
    kind="error"
    :code="problemCode(store.state.error)"
  >
    <template #actions>
      <UiButton
        variant="secondary"
        @click="store.load()"
      >
        {{ t('common.retry') }}
      </UiButton>
    </template>
  </UiState>
  <div
    v-else
    class="screen"
  >
    <UiTabs
      v-model="tab"
      :tabs="tabs"
      :label="t('config.workflow.tabs.label')"
    />
    <section
      v-if="tab === 'versions'"
      role="tabpanel"
      :aria-label="t('config.workflow.tabs.versions')"
    >
      <WorkflowVersions
        :versions="store.state.versions"
        :current-number="store.state.currentNumber"
        :has-more="store.state.nextCursor !== null"
        :loading-more="store.state.loadingMore"
        :load-more-error="store.state.loadMoreError ? problemCode(store.state.loadMoreError) : undefined"
        :pending-tickets="migration.state.preview?.ticketCount ?? 0"
        :migration-running="migration.state.preview?.runningMigrationId != null"
        @read="read"
        @compare="compare"
        @load-more="store.loadMore()"
        @migrate="migration.open()"
      >
        <template
          v-if="migration.state.pass"
          #migration
        >
          <TicketMigrationProgress :pass="migration.state.pass" />
        </template>
      </WorkflowVersions>
    </section>
    <section
      v-else-if="tab === 'edit'"
      role="tabpanel"
      :aria-label="t('config.workflow.tabs.edit')"
    >
      <WorkflowEditor
        :store="store"
        :statuses="statuses"
        :teams="teams"
        :lookup="lookup"
        :layout="layout"
        :product-id="productId"
        :default-new-status-id="defaultNewStatusId"
        :submit="submit"
      />
    </section>
    <section
      v-else
      role="tabpanel"
      :aria-label="t('config.workflow.tabs.compare')"
    >
      <WorkflowCompare
        v-model:left="left"
        v-model:right="right"
        :store="store"
        :statuses="statuses"
        :lookup="lookup"
      />
    </section>
    <TicketMigrationDialog
      v-if="migration.state.preview && migration.state.version"
      :open="migration.state.open"
      :preview="migration.state.preview"
      :statuses="statuses"
      :version="migration.state.version"
      :busy="migration.state.starting"
      :error="migration.state.error"
      @confirm="migration.start($event)"
      @dismiss="migration.dismiss()"
    />
  </div>
</template>

<style scoped>
.screen {
  display: grid;
  grid-template-columns: minmax(0, 1fr); /* a wide table never widens the page */
  gap: var(--space-4);
}
</style>
