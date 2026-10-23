<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ZendeskImportItem, ZendeskImportRun } from '@tasuke/sdk';
import type { PagedListState } from '../../utils/paged-list';
import { problemCode } from '../../utils/problem';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';

/** An item of the report keyed by its Zendesk id, so the paged list can tell rows apart. */
export type ZendeskItemRow = ZendeskImportItem & { readonly id: string };

/**
 * ADR-0079 §5, the report of a run (presentational): one row per ticket with its Zendesk id, its Tasuke number, the outcome, the reason code and the files that were not
 * imported, by name; filters by outcome and reason code; the next page on request; and the downloads of the whole report, JSON or CSV. Golden rule 7: ids, numbers, codes and file
 * names only, never an address, a phone, a subject or a text.
 */
const props = defineProps<{ run: ZendeskImportRun; items: PagedListState<ZendeskItemRow>; outcome: string; reason: string }>();
const emit = defineEmits<{ filter: [value: { outcome: string; reason: string }]; loadMore: []; retry: [] }>();
const { t } = useI18n();

const OUTCOMES = ['imported', 'updated', 'would_import', 'would_update', 'skipped', 'rejected', 'left_out', 'failed', 'pending'] as const;
const outcomeChoice = ref(props.outcome);
const reasonChoice = ref(props.reason);
watch(
  () => [props.outcome, props.reason] as const,
  ([outcome, reason]) => {
    outcomeChoice.value = outcome;
    reasonChoice.value = reason;
  },
);
const outcomeOptions = computed(() => OUTCOMES.map((outcome) => ({ value: outcome, label: t(`zendeskImport.report.outcome.${outcome}`) })));
const filtered = computed(() => props.outcome !== '' || props.reason !== '');
const reportUrl = (format: 'json' | 'csv'): string => `/api/imports/zendesk/runs/${encodeURIComponent(props.run.id)}/report?format=${format}`;
const outcomeLabel = (outcome: string): string => t(`zendeskImport.report.outcome.${outcome}`);
const failure = (error: unknown): string => problemCode(error);
</script>

<template>
  <ConfigCard
    :title="t('zendeskImport.report.title')"
    :purpose="t('zendeskImport.report.purpose')"
    data-part="zendesk-report"
  >
    <div class="zd-report__bar">
      <form
        class="zd-report__filters"
        novalidate
        @submit.prevent="emit('filter', { outcome: outcomeChoice, reason: reasonChoice.trim() })"
      >
        <UiSelect
          v-model="outcomeChoice"
          data-part="report-outcome"
          :label="t('zendeskImport.report.outcomeFilter')"
          :options="outcomeOptions"
          :placeholder="t('zendeskImport.report.allOutcomes')"
        />
        <UiInput
          v-model="reasonChoice"
          data-part="report-reason"
          :label="t('zendeskImport.report.reasonFilter')"
          :hint="t('zendeskImport.report.reasonHint')"
          autocomplete="off"
          :maxlength="64"
        />
        <div class="zd-report__submit">
          <UiButton
            type="submit"
            variant="secondary"
          >
            {{ t('zendeskImport.report.filter') }}
          </UiButton>
        </div>
      </form>
      <div class="zd-report__downloads">
        <a
          :href="reportUrl('csv')"
          download
          data-part="report-csv"
        >{{ t('zendeskImport.report.downloadCsv') }}</a>
        <a
          :href="reportUrl('json')"
          download
          data-part="report-json"
        >{{ t('zendeskImport.report.downloadJson') }}</a>
      </div>
    </div>

    <UiState
      v-if="items.status === 'loading' || items.status === 'idle'"
      kind="loading"
      :title="t('zendeskImport.report.loading')"
    />
    <div
      v-else-if="items.status === 'error'"
      class="zd-report__error"
    >
      <UiState
        kind="error"
        :title="t('zendeskImport.report.loadError')"
        :code="failure(items.error)"
      />
      <UiButton
        variant="secondary"
        data-part="report-retry"
        @click="emit('retry')"
      >
        {{ t('common.retry') }}
      </UiButton>
    </div>
    <p
      v-else-if="items.items.length === 0"
      class="zd-report__none"
    >
      {{ filtered ? t('zendeskImport.report.noMatch') : t('zendeskImport.report.noItems') }}
    </p>
    <template v-else>
      <table
        class="cfg-table zd-report__table"
        :aria-label="t('zendeskImport.report.title')"
      >
        <thead>
          <tr>
            <th scope="col">
              {{ t('zendeskImport.report.columns.zendeskId') }}
            </th>
            <th scope="col">
              {{ t('zendeskImport.report.columns.number') }}
            </th>
            <th scope="col">
              {{ t('zendeskImport.report.columns.outcome') }}
            </th>
            <th scope="col">
              {{ t('zendeskImport.report.columns.reason') }}
            </th>
            <th scope="col">
              {{ t('zendeskImport.report.columns.attachments') }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in items.items"
            :key="item.id"
          >
            <td :data-label="t('zendeskImport.report.columns.zendeskId')">
              {{ item.zendeskId }}
            </td>
            <td :data-label="t('zendeskImport.report.columns.number')">
              {{ item.number ?? t('common.none') }}
            </td>
            <td :data-label="t('zendeskImport.report.columns.outcome')">
              {{ outcomeLabel(item.outcome) }}
            </td>
            <td
              class="zd-report__code"
              :data-label="t('zendeskImport.report.columns.reason')"
            >
              {{ [item.reason, item.field].filter(Boolean).join(' · ') || t('common.none') }}
            </td>
            <td :data-label="t('zendeskImport.report.columns.attachments')">
              <template v-if="item.attachmentsSkipped.length === 0">
                {{ t('common.none') }}
              </template>
              <ul
                v-else
                class="zd-report__files"
              >
                <li
                  v-for="file in item.attachmentsSkipped"
                  :key="`${file.commentId}:${file.fileName}`"
                >
                  {{ file.fileName }} <span class="zd-report__code">({{ file.reason }})</span>
                </li>
              </ul>
            </td>
          </tr>
        </tbody>
      </table>
      <p
        v-if="items.loadMoreError !== undefined"
        class="zd-report__none"
        role="alert"
      >
        {{ t('zendeskImport.report.moreError') }}
      </p>
      <div
        v-if="items.nextCursor !== null"
        class="cfg-card__foot"
      >
        <UiButton
          variant="secondary"
          data-part="report-more"
          :busy="items.loadingMore"
          @click="emit('loadMore')"
        >
          {{ t('zendeskImport.report.more') }}
        </UiButton>
      </div>
    </template>
  </ConfigCard>
</template>

<style scoped>
.zd-report__bar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-end;
  justify-content: space-between;
}

.zd-report__filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-start;
}

.zd-report__submit {
  padding-block-start: var(--space-5);
}

.zd-report__downloads {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.zd-report__downloads a {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  color: var(--color-action);
  font-weight: 600;
}

.zd-report__code {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.zd-report__files {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-wrap: anywhere;
}

.zd-report__none {
  color: var(--color-ink-muted);
}

.zd-report__error {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}
</style>
