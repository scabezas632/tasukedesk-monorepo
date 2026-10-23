<script setup lang="ts">
import type { ZendeskImportRun } from '@tasuke/sdk';
import { formatDateTime } from '../../utils/format';
import type { PagedListState } from '../../utils/paged-list';
import { problemCode } from '../../utils/problem';
import { runKind } from '../../utils/zendesk-import';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';

/** ADR-0079 §5, the runs of the organization, newest first (presentational): each with its kind, its state and when it started, and the report of the one chosen. */
defineProps<{ runs: PagedListState<ZendeskImportRun>; selectedId: string | null }>();
const emit = defineEmits<{ select: [id: string]; loadMore: []; retry: [] }>();
const { t, locale } = useI18n();
</script>

<template>
  <ConfigCard
    :title="t('zendeskImport.report.history.title')"
    :purpose="t('zendeskImport.report.history.purpose')"
    data-part="zendesk-history"
  >
    <UiState
      v-if="runs.status === 'loading' || runs.status === 'idle'"
      kind="loading"
      :title="t('common.loading')"
    />
    <div
      v-else-if="runs.status === 'error'"
      class="zd-history__error"
    >
      <UiState
        kind="error"
        :title="t('zendeskImport.report.history.loadError')"
        :code="problemCode(runs.error)"
      />
      <UiButton
        variant="secondary"
        @click="emit('retry')"
      >
        {{ t('common.retry') }}
      </UiButton>
    </div>
    <p
      v-else-if="runs.items.length === 0"
      class="zd-history__muted"
    >
      {{ t('zendeskImport.report.history.none') }}
    </p>
    <ul
      v-else
      class="zd-history__list"
    >
      <li
        v-for="run in runs.items"
        :key="run.id"
        class="zd-history__row"
      >
        <div>
          <p class="zd-history__kind">
            {{ t('zendeskImport.report.history.row', { kind: t(`zendeskImport.run.kind.${runKind(run)}`), state: t(`zendeskImport.run.state.${run.state}`) }) }}
          </p>
          <p class="zd-history__muted">
            {{ t('zendeskImport.report.history.queuedAt', { date: formatDateTime(run.queuedAt, locale) }) }}
          </p>
        </div>
        <span
          v-if="run.id === selectedId"
          class="zd-history__muted"
          aria-current="true"
        >{{ t('zendeskImport.report.history.shown') }}</span>
        <UiButton
          v-else
          variant="quiet"
          :data-part="`history-show-${run.id}`"
          @click="emit('select', run.id)"
        >
          {{ t('zendeskImport.report.history.show') }}
        </UiButton>
      </li>
    </ul>
    <p
      v-if="runs.loadMoreError !== undefined"
      class="zd-history__muted"
      role="alert"
    >
      {{ t('zendeskImport.report.history.moreError') }}
    </p>
    <div
      v-if="runs.nextCursor !== null"
      class="cfg-card__foot"
    >
      <UiButton
        variant="secondary"
        data-part="history-more"
        :busy="runs.loadingMore"
        @click="emit('loadMore')"
      >
        {{ t('zendeskImport.report.history.more') }}
      </UiButton>
    </div>
  </ConfigCard>
</template>

<style scoped>
.zd-history__list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.zd-history__row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2) 0;
  border-block-end: 1px solid var(--color-line);
}

.zd-history__row:last-child {
  border-block-end: 0;
}

.zd-history__kind {
  font-weight: 600;
}

.zd-history__muted {
  color: var(--color-ink-muted);
}

.zd-history__error {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}
</style>
