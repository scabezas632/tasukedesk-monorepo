<script setup lang="ts">
import { computed } from 'vue';
import type { WorkflowVersionSummary } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';

/**
 * The versions the product's workflow has had, newest first. Nothing disappears: a version that was replaced stays here, readable, marked as replaced and by which one. The current one is the
 * version new tickets are born with. Tickets stay on their version until an administrator passes them to the current one (ADR-0142): `pendingTickets` is how many remain on older versions,
 * and while some do (and no pass runs) the current version offers `migrate`. The `migration` slot carries the progress or the result of a pass.
 */
const props = withDefaults(
  defineProps<{ versions: readonly WorkflowVersionSummary[]; currentNumber: number | undefined; hasMore: boolean; loadingMore: boolean; loadMoreError?: string; pendingTickets?: number; migrationRunning?: boolean }>(),
  { loadMoreError: undefined, pendingTickets: 0, migrationRunning: false },
);
const emit = defineEmits<{ read: [number: number]; compare: [number: number]; 'load-more': []; migrate: [] }>();
const { t, locale } = useI18n();
const isCurrent = (number: number): boolean => number === props.currentNumber;
const canMigrate = computed(() => props.pendingTickets > 0 && !props.migrationRunning);
</script>

<template>
  <div class="versions">
    <slot name="migration" />
    <p
      v-if="canMigrate"
      class="cfg-muted"
      data-part="pending-tickets"
    >
      {{ t('config.workflow.versions.pendingTickets', { count: pendingTickets }, pendingTickets) }}
    </p>
    <UiState
      v-if="versions.length === 0"
      kind="empty"
      compact
      :description="t('config.workflow.versions.empty')"
    />
    <table
      v-else
      class="cfg-table"
      :aria-label="t('config.workflow.versions.table')"
    >
      <thead>
        <tr>
          <th scope="col">
            {{ t('config.workflow.versions.columns.version') }}
          </th>
          <th scope="col">
            {{ t('config.workflow.versions.columns.situation') }}
          </th>
          <th scope="col">
            {{ t('config.workflow.versions.columns.published') }}
          </th>
          <th
            scope="col"
            class="cfg-table__narrow"
          >
            {{ t('config.workflow.versions.columns.steps') }}
          </th>
          <th
            scope="col"
            class="cfg-table__actions"
          >
            {{ t('config.actions') }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="version in versions"
          :key="version.number"
          :data-version="version.number"
        >
          <td :data-label="t('config.workflow.versions.columns.version')">
            <span
              class="cfg-strong"
              data-part="number"
            >{{ t('config.workflow.versions.version', { number: version.number }) }}</span>
          </td>
          <td :data-label="t('config.workflow.versions.columns.situation')">
            <span
              v-if="isCurrent(version.number)"
              class="cfg-tag versions__current"
              data-part="current"
            >{{ t('config.workflow.versions.current') }}</span>
            <span
              v-else
              class="cfg-tag cfg-tag--archived"
              data-part="replaced"
            >{{ t('config.workflow.versions.replacedBy', { number: version.number + 1 }) }}</span>
          </td>
          <td :data-label="t('config.workflow.versions.columns.published')">
            {{ formatDate(version.publishedAt, locale) }}
          </td>
          <td :data-label="t('config.workflow.versions.columns.steps')">
            {{ t('config.workflow.versions.steps', { count: version.transitionCount }) }}
          </td>
          <td :data-label="t('config.actions')">
            <div class="cfg-actions">
              <UiButton
                variant="quiet"
                data-part="read"
                @click="emit('read', version.number)"
              >
                {{ t('config.workflow.versions.read') }}
              </UiButton>
              <UiButton
                v-if="isCurrent(version.number) && canMigrate"
                variant="secondary"
                data-part="migrate"
                @click="emit('migrate')"
              >
                {{ t('config.workflow.versions.migrate') }}
              </UiButton>
              <UiButton
                v-if="!isCurrent(version.number) && currentNumber !== undefined"
                variant="quiet"
                data-part="compare"
                @click="emit('compare', version.number)"
              >
                {{ t('config.workflow.versions.compareWithCurrent') }}
              </UiButton>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
    <UiState
      v-if="loadMoreError"
      kind="error"
      :code="loadMoreError"
    />
    <div v-if="hasMore">
      <UiButton
        variant="secondary"
        data-part="load-more"
        :busy="loadingMore"
        @click="emit('load-more')"
      >
        {{ t('config.workflow.versions.loadMore') }}
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.versions {
  display: grid;
  grid-template-columns: minmax(0, 1fr); /* a wide table never widens the page */
  gap: var(--space-3);
}

.versions__current {
  margin-inline-start: 0;
  border-width: 2px;
}

.cfg-tag--archived {
  margin-inline-start: 0;
  white-space: normal;
}
</style>
