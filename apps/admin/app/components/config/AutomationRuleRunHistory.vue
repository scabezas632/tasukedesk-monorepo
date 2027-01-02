<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import type { AutomationRule, AutomationRuleRun } from '@tasuke/sdk';
import { useNow } from '../../composables/useNow';
import { runEventLabel, sayActionResult } from '../../utils/automation-rule-runs';
import type { RunWords } from '../../utils/automation-rule-runs';
import { sayAutomationRule } from '../../utils/automation-rule-sentence';
import type { RuleNames } from '../../utils/automation-rule-sentence';
import { formatRecentDateTime } from '../../utils/format';
import { createPagedList, type PagedList } from '../../utils/paged-list';
import { problemCode } from '../../utils/problem';
import { ticketPath } from '../../utils/ticket-links';
import AutomationActionResult from './AutomationActionResult.vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';
import { ticketSubject } from '../../utils/ticket-people';

/** Which tickets a rule applied to, when, and what each action changed (ADR-0085 §7, ADR-0148): a table that takes the place of the list, as the editor does. */
const props = defineProps<{ productId: string; rule: AutomationRule; names: RuleNames }>();
const emit = defineEmits<{ close: [] }>();
const { t, te, locale } = useI18n();
const api = useApi();
const now = useNow(60_000);
const words = computed((): RunWords => ({ t: (key, params) => t(key, params ?? {}), te: (key) => te(key), locale: locale.value }));

const runs = shallowRef<PagedList<AutomationRuleRun>>();
watch(
  () => props.rule.id,
  (ruleId) => {
    runs.value = createPagedList<AutomationRuleRun>({ api, url: `/api/products/${props.productId}/automation-rules/${ruleId}/runs`, limit: 25 });
    void runs.value.load();
  },
  { immediate: true },
);

/** What triggered a run, only when it is not what triggers the rule today: the rule was changed since. */
const eventSince = (run: AutomationRuleRun): string | undefined => {
  const { trigger } = props.rule;
  return run.event === (trigger.type === 'EVENT' ? trigger.event : null) ? undefined : runEventLabel(run.event, words.value);
};
const day = (iso: string): string => {
  const said = formatRecentDateTime(iso, now.value, locale.value);
  return said.charAt(0).toLocaleUpperCase(locale.value) + said.slice(1);
};
</script>

<template>
  <div
    class="automation-runs"
    data-part="automation-run-history"
  >
    <div class="automation-runs__bar">
      <UiButton
        variant="quiet"
        data-part="automation-cancel"
        @click="emit('close')"
      >
        <UiIcon name="arrow-left" />
        {{ t('config.automations.backToAll') }}
      </UiButton>
    </div>
    <p
      class="automation-runs__sentence"
      data-part="run-sentence"
    >
      {{ sayAutomationRule(rule, names, words) }}
    </p>
    <p class="automation-runs__purpose">
      {{ t('config.automations.runs.purpose') }}
    </p>
    <template v-if="runs !== undefined">
      <UiState
        v-if="runs.state.status === 'loading' || runs.state.status === 'idle'"
        kind="loading"
        :title="t('common.loading')"
      />
      <div
        v-else-if="runs.state.status === 'error'"
        class="automation-runs__error"
      >
        <UiState
          kind="error"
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
      <UiState
        v-else-if="runs.state.items.length === 0"
        kind="empty"
        :title="t('config.automations.runs.none')"
      />
      <!-- The roles are written out because a phone lays the rows out as blocks, which drops the ones of a table. -->
      <table
        v-else
        class="cfg-table"
        role="table"
      >
        <thead role="rowgroup">
          <tr role="row">
            <th
              v-for="column in ['when', 'ticket', 'what', 'outcome']"
              :key="column"
              role="columnheader"
              scope="col"
              :class="`automation-runs__${column}`"
            >
              {{ t(`config.automations.runs.columns.${column}`) }}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          <template
            v-for="(run, place) in runs.state.items"
            :key="run.id"
          >
            <tr
              v-for="(action, index) in run.actions"
              :key="index"
              role="row"
              :class="{ 'automation-runs__more': index < run.actions.length - 1, 'automation-runs__last': place === runs.state.items.length - 1 }"
              :data-part="index === 0 ? 'automation-run-row' : 'automation-run-more'"
            >
              <template v-if="index === 0">
                <td
                  role="cell"
                  :rowspan="run.actions.length"
                  :data-label="t('config.automations.runs.columns.when')"
                >
                  <time :datetime="run.ranAt">{{ day(run.ranAt) }}</time>
                  <span
                    v-if="eventSince(run)"
                    class="automation-runs__event"
                  >{{ eventSince(run) }}</span>
                </td>
                <td
                  role="cell"
                  :rowspan="run.actions.length"
                  :data-label="t('config.automations.runs.columns.ticket')"
                  data-part="run-ticket"
                >
                  <template v-if="run.ticket">
                    <NuxtLink
                      class="automation-runs__number"
                      :to="ticketPath(run.ticketId)"
                    >{{ run.ticket.number }}</NuxtLink>
                    <span class="automation-runs__subject">{{ ticketSubject(run.ticket, t) }}</span>
                  </template>
                  <span
                    v-else
                    class="cfg-muted"
                  >{{ t('config.automations.runs.ticketGone') }}</span>
                </td>
              </template>
              <td
                role="cell"
                :data-label="t('config.automations.runs.columns.what')"
                data-part="run-what"
              >
                <AutomationActionResult :said="sayActionResult(action, names.lookup, words)" />
              </td>
              <td
                role="cell"
                :data-label="t('config.automations.runs.columns.outcome')"
                data-part="run-outcome"
              >
                {{ t(`config.automations.runs.outcome.${action.outcome}`) }}
              </td>
            </tr>
          </template>
        </tbody>
      </table>
      <p
        v-if="runs.state.loadMoreError !== undefined"
        class="automation-runs__purpose"
        role="alert"
      >
        {{ t('config.automations.runs.moreError') }}
      </p>
      <div v-if="runs.state.nextCursor !== null">
        <UiButton
          variant="secondary"
          data-part="automation-runs-more"
          :busy="runs.state.loadingMore"
          @click="runs.loadMore()"
        >
          {{ t('config.automations.runs.more') }}
        </UiButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.automation-runs {
  display: grid;
  gap: var(--space-4);
}
.automation-runs__bar {
  margin-inline-start: calc(-1 * var(--space-4)); /* the words of a quiet button line up with the page */
}
.automation-runs__sentence,
.automation-runs__purpose {
  margin: 0;
  max-inline-size: 72ch;
  text-wrap: pretty;
}
.automation-runs__purpose {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
.automation-runs__error {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}
.automation-runs__when {
  inline-size: 11rem;
}
.automation-runs__outcome {
  inline-size: 8rem;
}
.cfg-table td {
  vertical-align: top;
  overflow-wrap: anywhere;
}
.automation-runs__event,
.automation-runs__subject {
  display: block;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
.automation-runs__number {
  font-weight: 600;
}
/* The actions of one run are one row: no line between them, and the cells that span them all close the table when the run is the last one. */
.automation-runs__more td:not([rowspan]) {
  border-bottom: 0;
}
.automation-runs__last td[rowspan] {
  border-bottom: 0;
}
.automation-runs__last td[rowspan]:first-child {
  border-end-start-radius: var(--radius-card);
}
.cfg-table tbody .automation-runs__last:last-child td:first-child:not([rowspan]) {
  border-end-start-radius: 0;
}
@media (max-width: 47.99rem) {
  .cfg-table .automation-runs__more {
    padding-bottom: 0;
    border-bottom: 0;
  }
  .automation-runs__number {
    display: inline-block;
    padding-block: 0.75rem;
    margin-block: -0.5rem; /* the target reaches 44 px without pushing the subject away */
  }
}
</style>
