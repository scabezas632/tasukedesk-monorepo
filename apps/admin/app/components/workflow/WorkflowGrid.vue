<script setup lang="ts">
import { computed, ref } from 'vue';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import type { CompareRow } from '../../utils/workflow-editor';
import UiCheckbox from '../ui/UiCheckbox.vue';
import WorkflowEdgeFacts from './WorkflowEdgeFacts.vue';

/**
 * Two versions (or a version and a draft) on one grid: a row for every step either has, always in the order of the statuses, so a step keeps its row from one side to the other and only what
 * changed moves. A side where the step does not exist says so, hatched and in words. With no `rightLabel` it is just one version, read.
 */
const props = defineProps<{ rows: readonly CompareRow[]; lookup: Lookup; leftLabel: string; rightLabel?: string }>();
const { t } = useI18n();

const onlyChanges = ref(false);
const comparing = computed(() => props.rightLabel !== undefined);
const changed = computed(() => props.rows.filter((row) => row.kind !== 'same').length);
const shown = computed(() => (comparing.value && onlyChanges.value ? props.rows.filter((row) => row.kind !== 'same') : props.rows));

const statusName = (id: string): string => cellText(id, props.lookup.statusName(id));
const archived = (id: string): boolean => props.lookup.status(id)?.archived === true;
const fieldsText = (row: CompareRow): string => row.fields.map((field) => t(`config.workflow.fields.${field}`)).join(', ');
const changeText = (row: CompareRow): string => (row.kind === 'changed' ? t('config.workflow.compare.changedFields', { fields: fieldsText(row) }) : t(`config.workflow.compare.${row.kind}`));
</script>

<template>
  <div class="grid">
    <div
      v-if="comparing"
      class="grid__bar"
    >
      <p
        class="grid__summary"
        data-part="summary"
        role="status"
      >
        {{ rows.length === 0 ? t('config.workflow.compare.emptyVersion') : changed === 0 ? t('config.workflow.compare.identical') : t('config.workflow.compare.summary', { changed, total: rows.length }) }}
      </p>
      <UiCheckbox
        v-if="changed > 0"
        v-model="onlyChanges"
        data-part="only-changes"
        :label="t('config.workflow.compare.onlyChanges')"
      />
    </div>
    <p
      v-else
      class="grid__summary"
      data-part="summary"
    >
      {{ rows.length === 0 ? t('config.workflow.compare.emptyVersion') : t('config.workflow.compare.summaryRead', { total: rows.length }) }}
    </p>
    <table
      v-if="shown.length > 0"
      class="cfg-table grid__table"
      :aria-label="t('config.workflow.compare.table')"
    >
      <thead>
        <tr>
          <th scope="col">
            {{ t('config.workflow.compare.from') }}
          </th>
          <th scope="col">
            {{ t('config.workflow.compare.to') }}
          </th>
          <th
            scope="col"
            data-part="left-label"
          >
            {{ leftLabel }}
          </th>
          <th
            v-if="comparing"
            scope="col"
            data-part="right-label"
          >
            {{ rightLabel }}
          </th>
          <th
            v-if="comparing"
            scope="col"
            class="grid__change"
          >
            {{ t('config.workflow.compare.change') }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in shown"
          :key="`${row.fromStatusId}>${row.toStatusId}`"
          :class="{ 'grid__row--marked': row.kind !== 'same' }"
          :data-kind="row.kind"
          :data-edge="`${row.fromStatusId}>${row.toStatusId}`"
        >
          <td :data-label="t('config.workflow.compare.from')">
            <span
              class="cfg-strong"
              data-part="from"
            >{{ statusName(row.fromStatusId) }}</span>
            <span
              v-if="archived(row.fromStatusId)"
              class="cfg-tag cfg-tag--archived"
            >{{ t('config.archived') }}</span>
          </td>
          <td :data-label="t('config.workflow.compare.to')">
            <span
              class="cfg-strong"
              data-part="to"
            >{{ statusName(row.toStatusId) }}</span>
            <span
              v-if="archived(row.toStatusId)"
              class="cfg-tag cfg-tag--archived"
            >{{ t('config.archived') }}</span>
          </td>
          <td
            :data-label="leftLabel"
            data-part="left"
          >
            <WorkflowEdgeFacts
              v-if="row.left"
              :edge="row.left"
              :lookup="lookup"
            />
            <span
              v-else
              class="grid__absent"
            >{{ t('config.workflow.compare.absent') }}</span>
          </td>
          <td
            v-if="comparing"
            :data-label="rightLabel"
            data-part="right"
          >
            <WorkflowEdgeFacts
              v-if="row.right"
              :edge="row.right"
              :lookup="lookup"
            />
            <span
              v-else
              class="grid__absent"
            >{{ t('config.workflow.compare.absent') }}</span>
          </td>
          <td
            v-if="comparing"
            :data-label="t('config.workflow.compare.change')"
          >
            <span
              class="grid__tag"
              :class="row.kind === 'same' ? 'sr-only' : 'cfg-tag'"
              data-part="change"
            >{{ changeText(row) }}</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr); /* a wide table never widens the page */
  gap: var(--space-3);
}

.grid__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
}

.grid__summary {
  font-weight: 600;
}

.grid__table th.grid__change {
  width: 11rem;
}

/* A side where the step does not exist: the hatch and words, never color alone (the same grammar as a refusal). */
.grid__absent {
  display: block;
  padding: var(--space-1) var(--space-2);
  background: var(--hatch), var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
  color: var(--color-ink);
  font-size: var(--text-sm);
}

.grid__tag {
  margin-inline-start: 0;
  white-space: normal;
}

/* A row that changed is marked as a whole: a patterned leading edge (never color) and heavier step names. An unchanged row says nothing, so the differences are what the eye finds. */
.grid__row--marked {
  background: repeating-linear-gradient(135deg, var(--color-ink) 0 2px, transparent 2px 4px) no-repeat left / 6px 100%;
}

.grid__row--marked .cfg-strong {
  font-weight: 700;
}

tr[data-kind='added'] .grid__tag,
tr[data-kind='removed'] .grid__tag,
tr[data-kind='changed'] .grid__tag {
  border-width: 2px;
}
</style>
