<script setup lang="ts">
import { onMounted, shallowRef, watch } from 'vue';
import type { AutomationRule, AutomationRuleRun } from '@tasuke/sdk';
import { describeRunActions, runEventLabel } from '../../utils/automation-rule-runs';
import { formatDateTime } from '../../utils/format';
import { createPagedList, type PagedList } from '../../utils/paged-list';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { ticketPath } from '../../utils/ticket-links';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';

/** A pageable list of when a rule ran and what each action did (ADR-0085 §7). */
const props = defineProps<{ productId: string; rule: AutomationRule }>();
const { t, te, locale } = useI18n();
const api = useApi();

const runs = shallowRef<PagedList<AutomationRuleRun> | null>(null);

function bindList(): void {
  runs.value = createPagedList<AutomationRuleRun>({
    api,
    url: `/api/products/${props.productId}/automation-rules/${props.rule.id}/runs`,
    limit: 25,
  });
  void runs.value.load();
}

onMounted(bindList);
watch(() => props.rule.id, bindList);

const refused = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
</script>

<template>
  <div
    class="automation-runs"
    data-part="automation-run-history"
  >
    <p class="automation-runs__purpose">
      {{ t('config.automations.runs.purpose') }}
    </p>
    <template v-if="runs !== null">
      <UiState
        v-if="runs.state.status === 'loading' || runs.state.status === 'idle'"
        kind="loading"
        compact
        :title="t('common.loading')"
      />
      <div
        v-else-if="runs.state.status === 'error'"
        class="automation-runs__error"
      >
        <UiState
          kind="error"
          compact
          :title="t('config.automations.runs.loadError')"
          :code="problemCode(runs.state.error)"
        />
        <UiButton
          variant="secondary"
          data-part="automation-runs-retry"
          @click="runs.load()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </div>
      <p
        v-else-if="runs.state.items.length === 0"
        class="automation-runs__empty"
      >
        {{ t('config.automations.runs.none') }}
      </p>
      <ol
        v-else
        class="automation-runs__list"
      >
        <li
          v-for="run in runs.state.items"
          :key="run.id"
          class="automation-runs__row"
          data-part="automation-run-row"
        >
          <p class="automation-runs__when">
            <time :datetime="run.ranAt">{{ formatDateTime(run.ranAt, locale) }}</time>
            <span aria-hidden="true"> · </span>
            <span>{{ runEventLabel(run.event, t, (key) => te(key)) }}</span>
          </p>
          <p class="automation-runs__ticket">
            <NuxtLink :to="ticketPath(run.ticketId)">
              {{ t('config.automations.runs.ticketLink') }}
            </NuxtLink>
          </p>
          <ul class="automation-runs__actions">
            <li
              v-for="(line, index) in describeRunActions(run, t, (key) => te(key), refused)"
              :key="index"
            >
              {{ line }}
            </li>
          </ul>
        </li>
      </ol>
      <p
        v-if="runs.state.loadMoreError !== undefined"
        class="automation-runs__more-error"
        role="alert"
      >
        {{ t('config.automations.runs.moreError') }}
      </p>
      <UiButton
        v-if="runs.state.nextCursor !== null"
        variant="secondary"
        data-part="automation-runs-more"
        :busy="runs.state.loadingMore"
        @click="runs.loadMore()"
      >
        {{ t('config.automations.runs.more') }}
      </UiButton>
    </template>
  </div>
</template>

<style scoped>
.automation-runs {
  display: grid;
  gap: var(--space-4);
}
.automation-runs__purpose {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--text-sm);
}
.automation-runs__error {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}
.automation-runs__empty,
.automation-runs__more-error {
  margin: 0;
  color: var(--color-text-muted);
}
.automation-runs__list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: var(--space-4);
}
.automation-runs__row {
  padding-bottom: var(--space-3);
  border-bottom: 1px solid var(--color-border);
}
.automation-runs__row:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}
.automation-runs__when {
  margin: 0;
  font-weight: 600;
}
.automation-runs__ticket {
  margin: var(--space-1) 0 0;
  font-size: var(--text-sm);
}
.automation-runs__actions {
  margin: var(--space-2) 0 0;
  padding-left: var(--space-4);
  color: var(--color-text-muted);
  font-size: var(--text-sm);
}
</style>
