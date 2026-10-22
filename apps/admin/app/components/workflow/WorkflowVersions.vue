<script setup lang="ts">
import type { WorkflowVersionSummary } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';

/**
 * The versions the product's workflow has had, newest first. Nothing disappears: a version that was replaced stays here, readable, marked as replaced and by which one. The current one is the
 * version new tickets are born with; older tickets keep theirs.
 */
const props = defineProps<{ versions: readonly WorkflowVersionSummary[]; currentNumber: number | undefined; hasMore: boolean; loadingMore: boolean; loadMoreError?: string }>();
const emit = defineEmits<{ read: [number: number]; compare: [number: number]; 'load-more': [] }>();
const { t, locale } = useI18n();
const isCurrent = (number: number): boolean => number === props.currentNumber;
</script>

<template>
  <div class="versions">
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
