<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Status, Team } from '@tasuke/sdk';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import { problemMessageKey } from '../../utils/problem';
import { statusGroups } from '../../utils/product-config';
import { pushToast } from '../../utils/toasts';
import { edgeKey, statusRank, stepTargets, validateDraft } from '../../utils/workflow-editor';
import type { Change, Edge, Issue } from '../../utils/workflow-editor';
import type { WorkflowStore } from '../../utils/workflow-store';
import UiButton from '../ui/UiButton.vue';
import WorkflowCanvas from './WorkflowCanvas.vue';
import WorkflowConflict from './WorkflowConflict.vue';
import WorkflowEdgeFacts from './WorkflowEdgeFacts.vue';
import WorkflowStepDialog from './WorkflowStepDialog.vue';

/**
 * The editor of the workflow, in two views of one draft (ADR-0088). The list, where it opens, is the complete and accessible path: every status by category with the steps that leave it,
 * each with who can take it and what must hold, edited in a dialog. The canvas (`WorkflowCanvas`) is optional: the same draft as a graph, edited in a side panel with the same form. Switching
 * views keeps what is not published yet. The draft is the version the administrator started from plus their edits; what the API would refuse is said before publishing in both views (and
 * publishing waits until it is solved), but the API is asked anyway and has the last word. When someone else published first, the conflict takes the place of either view.
 */
const props = defineProps<{ store: WorkflowStore; statuses: readonly Status[]; teams: readonly Team[]; lookup: Lookup }>();
const { t, te } = useI18n();

// Read through the prop on every use, never once: the store can be replaced under the editor (another product).
const state = computed(() => props.store.state);
const issues = computed(() => validateDraft(state.value.draft, { statuses: props.statuses, teams: props.teams }));
const changes = computed(() => props.store.changes.value);
const changeAt = computed(() => new Map<string, Change>(changes.value.map((change) => [edgeKey(change.fromStatusId, change.toStatusId), change])));
const flagged = computed(() => new Set(issues.value.flatMap((issue) => ('fromStatusId' in issue ? [edgeKey(issue.fromStatusId, issue.toStatusId)] : []))));
const rank = computed(() => statusRank(props.statuses));
const compareByRank = (a: string, b: string): number => {
  const [x, y] = [rank.value(a), rank.value(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]) || x[3].localeCompare(y[3]);
};

const name = (id: string): string => cellText(id, props.lookup.statusName(id));
const outgoing = (status: Status): Edge[] => state.value.draft.filter((edge) => edge.fromStatusId === status.id).sort((a, b) => compareByRank(a.toStatusId, b.toStatusId));
/** Every active status, and an archived one only while a step still leaves it (that step has to go before publishing). */
const groups = computed(() =>
  statusGroups(props.statuses).map((group) => ({ category: group.category, statuses: group.statuses.filter((status) => !status.archived || state.value.draft.some((edge) => edge.fromStatusId === status.id)) })),
);
const categoryOf = (id: string): string => {
  const status = props.lookup.status(id);
  return status === undefined ? '' : t(`tickets.category.${status.category}`);
};

function issueText(issue: Issue): string {
  const key = `config.workflow.issue.${issue.code}`;
  switch (issue.code) {
    case 'EMPTY':
    case 'TOO_MANY_EDGES':
      return t(key);
    case 'REOPEN_NOT_REFERENCED':
      return t(key, { status: name(issue.statusId) });
    case 'STATUS_NOT_AVAILABLE':
      return t(key, { from: name(issue.fromStatusId), to: name(issue.toStatusId), status: name(issue.statusId) });
    default:
      return t(key, { from: name(issue.fromStatusId), to: name(issue.toStatusId) });
  }
}

function changeText(change: Change): string {
  const params = { from: name(change.fromStatusId), to: name(change.toStatusId) };
  if (change.kind === 'added') return t('config.workflow.editor.pendingAdded', params);
  if (change.kind === 'removed') return t('config.workflow.editor.pendingRemoved', params);
  if (change.kind !== 'changed') return '';
  return t('config.workflow.editor.pendingChanged', { ...params, fields: change.fields.map((field) => t(`config.workflow.fields.${field}`)).join(', ') });
}

// The form of a step: adding from a status, or editing one of its steps.
const step = ref<{ readonly from: Status; readonly edge: Edge | undefined }>();
const targetsFor = (from: Status): Status[] => stepTargets(state.value.draft, props.statuses, from.id);

// The view of the draft: the list unless the administrator chooses the canvas; not kept anywhere, so the editor always opens on the list.
const VIEWS = ['list', 'canvas'] as const;
const view = ref<(typeof VIEWS)[number]>('list');
function save(edge: Edge): void {
  props.store.setEdge(edge);
  step.value = undefined;
}

async function publish(): Promise<void> {
  const outcome = await props.store.publish();
  if (outcome.ok) pushToast({ kind: 'success', message: t('config.toast.workflowPublished', { number: outcome.number }) });
}
</script>

<template>
  <div class="editor">
    <WorkflowConflict
      v-if="state.conflict"
      :store="store"
      :statuses="statuses"
      :lookup="lookup"
    />
    <template v-else>
      <div class="editor__bar">
        <div class="editor__facts">
          <p data-part="based-on">
            {{ t('config.workflow.editor.basedOn', { number: state.basedOn ?? '' }) }}
          </p>
          <p
            class="cfg-strong"
            data-part="changes"
            role="status"
          >
            {{ t('config.workflow.editor.changes', { count: changes.length }, changes.length) }}
          </p>
        </div>
        <div class="cfg-actions">
          <UiButton
            variant="quiet"
            data-part="discard"
            :disabled="changes.length === 0"
            @click="store.reset()"
          >
            {{ t('config.workflow.editor.discard') }}
          </UiButton>
          <UiButton
            data-part="publish"
            :busy="state.publishing"
            :disabled="changes.length === 0"
            :blocked="issues.length > 0 && changes.length > 0"
            :blocked-reason="t('config.workflow.editor.blockedReason')"
            @click="publish"
          >
            {{ t('config.workflow.editor.publish') }}
          </UiButton>
        </div>
      </div>

      <section
        v-if="state.rebased"
        class="editor__note"
        data-part="rebased"
      >
        <h2>{{ t('config.workflow.rebased.title', { number: state.basedOn ?? '' }) }}</h2>
        <p>{{ t('config.workflow.rebased.text', { carried: state.rebased.carried }) }}</p>
        <template v-if="state.rebased.conflicts.length > 0">
          <p>{{ t('config.workflow.rebased.conflicts') }}</p>
          <ul data-part="rebased-conflicts">
            <li
              v-for="conflict in state.rebased.conflicts"
              :key="`${conflict.fromStatusId}>${conflict.toStatusId}`"
            >
              {{ name(conflict.fromStatusId) }} → {{ name(conflict.toStatusId) }}
            </li>
          </ul>
        </template>
      </section>

      <p
        v-if="state.failure"
        class="editor__refusal"
        role="alert"
        data-part="failure"
      >
        {{ t(problemMessageKey(state.failure, (key) => te(key))) }}
      </p>

      <section
        v-if="issues.length > 0"
        class="editor__problems"
        data-part="problems"
        aria-labelledby="workflow-problems"
      >
        <h2 id="workflow-problems">
          {{ t('config.workflow.editor.problems') }}
        </h2>
        <ul>
          <li
            v-for="(issue, index) in issues"
            :key="index"
            :data-issue="issue.code"
          >
            {{ issueText(issue) }}
          </li>
        </ul>
        <p class="cfg-muted">
          {{ t('config.workflow.editor.problemsText') }}
        </p>
      </section>

      <section
        v-if="changes.length > 0"
        class="editor__pending"
        data-part="pending"
        aria-labelledby="workflow-pending"
      >
        <h2 id="workflow-pending">
          {{ t('config.workflow.editor.pending') }}
        </h2>
        <ul>
          <li
            v-for="change in changes"
            :key="`${change.kind}:${change.fromStatusId}>${change.toStatusId}`"
            :data-change="change.kind"
          >
            {{ changeText(change) }}
          </li>
        </ul>
      </section>

      <div class="editor__view">
        <div
          class="view-toggle"
          role="group"
          data-part="view"
          :aria-label="t('config.workflow.view.label')"
        >
          <button
            v-for="option in VIEWS"
            :key="option"
            type="button"
            class="view-toggle__option"
            :data-view="option"
            :aria-pressed="option === view ? 'true' : 'false'"
            @click="view = option"
          >
            {{ t(`config.workflow.view.${option}`) }}
          </button>
        </div>
        <p class="cfg-muted">
          {{ view === 'list' ? t('config.workflow.editor.groupHint') : t('config.workflow.canvas.hint') }}
        </p>
      </div>
      <WorkflowCanvas
        v-if="view === 'canvas'"
        :edges="state.draft"
        :statuses="statuses"
        :teams="teams"
        :lookup="lookup"
        :flagged="flagged"
        @save="(edge) => store.setEdge(edge)"
        @remove="(from, to) => store.dropEdge(from, to)"
      />
      <section
        v-for="group in view === 'list' ? groups : []"
        :key="group.category"
        class="group"
        :data-category="group.category"
      >
        <h2 v-if="group.statuses.length > 0">
          {{ t(`tickets.category.${group.category}`) }}
        </h2>
        <ul
          v-if="group.statuses.length > 0"
          class="group__list"
        >
          <li
            v-for="status in group.statuses"
            :key="status.id"
            class="status"
            :data-status="status.id"
          >
            <div class="status__head">
              <h3
                class="status__name"
                data-part="status-name"
              >
                {{ status.name }}
              </h3>
              <span
                v-if="status.syncRole === 'REOPEN'"
                class="cfg-tag"
                data-part="reopen"
                :title="t('config.workflow.editor.reopenHint')"
              >{{ t('config.statuses.syncRole.REOPEN') }}</span>
              <span
                v-if="status.archived"
                class="cfg-tag cfg-tag--archived"
              >{{ t('config.archived') }}</span>
              <UiButton
                v-if="!status.archived"
                class="status__add"
                variant="quiet"
                data-part="add-step"
                :aria-label="t('config.workflow.editor.addStepFrom', { status: status.name })"
                @click="step = { from: status, edge: undefined }"
              >
                {{ t('config.workflow.editor.addStep') }}
              </UiButton>
            </div>
            <ul
              v-if="outgoing(status).length > 0"
              class="edges"
            >
              <li
                v-for="edge in outgoing(status)"
                :key="edge.toStatusId"
                class="edge"
                :data-edge="`${edge.fromStatusId}>${edge.toStatusId}`"
                :data-change="changeAt.get(`${edge.fromStatusId}>${edge.toStatusId}`)?.kind"
              >
                <div class="edge__target">
                  <span
                    class="cfg-strong"
                    data-part="target"
                  >{{ t('config.workflow.editor.stepTo', { status: name(edge.toStatusId) }) }}</span>
                  <span class="cfg-muted edge__category">{{ categoryOf(edge.toStatusId) }}</span>
                  <span
                    v-if="changeAt.get(`${edge.fromStatusId}>${edge.toStatusId}`)?.kind === 'added'"
                    class="cfg-tag"
                    data-part="marker"
                  >{{ t('config.workflow.editor.added') }}</span>
                  <span
                    v-else-if="changeAt.get(`${edge.fromStatusId}>${edge.toStatusId}`)?.kind === 'changed'"
                    class="cfg-tag"
                    data-part="marker"
                  >{{ t('config.workflow.editor.changed') }}</span>
                  <span
                    v-if="flagged.has(`${edge.fromStatusId}>${edge.toStatusId}`)"
                    class="cfg-tag cfg-tag--archived"
                    data-part="flagged"
                  >{{ t('config.workflow.editor.flagged') }}</span>
                </div>
                <WorkflowEdgeFacts
                  :edge="edge"
                  :lookup="lookup"
                />
                <div class="cfg-actions">
                  <UiButton
                    v-if="!status.archived"
                    variant="quiet"
                    data-part="edit-step"
                    :aria-label="t('config.workflow.editor.editStepOf', { from: status.name, to: name(edge.toStatusId) })"
                    @click="step = { from: status, edge }"
                  >
                    {{ t('config.workflow.editor.editStep') }}
                  </UiButton>
                  <UiButton
                    variant="quiet"
                    data-part="remove-step"
                    :aria-label="t('config.workflow.editor.removeStepOf', { from: status.name, to: name(edge.toStatusId) })"
                    @click="store.dropEdge(edge.fromStatusId, edge.toStatusId)"
                  >
                    {{ t('config.workflow.editor.removeStep') }}
                  </UiButton>
                </div>
              </li>
            </ul>
            <p
              v-else
              class="cfg-muted"
            >
              {{ t('config.workflow.editor.noSteps') }}
            </p>
          </li>
        </ul>
      </section>
    </template>

    <WorkflowStepDialog
      :open="step !== undefined"
      :from="step?.from"
      :edge="step?.edge"
      :targets="step === undefined ? [] : targetsFor(step.from)"
      :statuses="statuses"
      :teams="teams"
      @save="save"
      @close="step = undefined"
    />
  </div>
</template>

<style scoped>
.editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr); /* a wide table never widens the page */
  gap: var(--space-4);
}

.editor__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.editor__facts {
  display: grid;
  gap: var(--space-1);
}

.editor__refusal,
.editor__problems {
  padding: var(--space-3) var(--space-4);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
  font-weight: 600;
}

.editor__problems {
  display: grid;
  gap: var(--space-2);
  font-weight: 400;
}

.editor__problems h2,
.editor__pending h2,
.editor__note h2 {
  font-size: var(--text-md);
}

.editor__problems ul,
.editor__pending ul {
  margin: 0;
  padding-inline-start: var(--space-5);
}

.editor__pending,
.editor__note {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.editor__view {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-4);
}

.editor__view p {
  margin: 0;
}

.view-toggle {
  display: inline-flex;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.view-toggle__option {
  min-block-size: var(--tap);
  padding-inline: var(--space-3);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
  background: var(--color-surface);
  border: none;
  cursor: pointer;
}

.view-toggle__option + .view-toggle__option {
  border-inline-start: 1px solid var(--color-line-strong);
}

.view-toggle__option[aria-pressed='true'] {
  color: var(--color-ink);
  background: var(--color-selected);
}

.view-toggle__option:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.group {
  display: grid;
  gap: var(--space-2);
}

.group > h2 {
  margin-top: var(--space-3);
  font-size: var(--text-md);
}

.group__list,
.edges {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.status {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.status__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.status__name {
  margin: 0;
  font-size: var(--text-base);
}

.status__add {
  margin-inline-start: auto;
}

.edge {
  display: grid;
  grid-template-columns: minmax(10rem, 16rem) minmax(0, 1fr) auto;
  gap: var(--space-2) var(--space-4);
  align-items: start;
  padding: var(--space-2) 0;
  border-top: 1px solid var(--color-line);
}

.edge__target {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
}

.edge__category {
  font-size: var(--text-sm);
}

.edge .cfg-tag {
  margin-inline-start: 0;
}

@media (max-width: 47.99rem) {
  .edge {
    grid-template-columns: minmax(0, 1fr);
  }

  .status__add {
    margin-inline-start: 0;
  }
}
</style>
