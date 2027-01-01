<script setup lang="ts" generic="Dashboard extends StoredDashboard">
import { computed, nextTick, ref, watch } from 'vue';
import type { ReportCard, ReportCardResult, ReportCardTickets } from '@tasuke/sdk';
import { useDashboardPeriod } from '../../../composables/useDashboardPeriod';
import type { Lookup } from '../../../utils/directory';
import { problemCode } from '../../../utils/problem';
import type { StoredDashboard } from '../../../utils/report-draft';
import { gridStyle, placeStyle } from '../../../utils/report-layout';
import { periodText } from '../../../utils/report-results';
import type { ReportOpened } from '../../../utils/report-results';
import { pushToast } from '../../../utils/toasts';
import ConfigDialog from '../../config/ConfigDialog.vue';
import ConfigPageAction from '../../config/ConfigPageAction.vue';
import UiButton from '../../ui/UiButton.vue';
import UiDateRange from '../../ui/UiDateRange.vue';
import UiMenu from '../../ui/UiMenu.vue';
import UiResizeHandle from '../../ui/UiResizeHandle.vue';
import UiState from '../../ui/UiState.vue';
import DashboardCard from './DashboardCard.vue';
import ReportTicketsPanel from './ReportTicketsPanel.vue';

/**
 * One report dashboard (ADR-0192), at `url` in the API and under `home` in the panel: its cards for the days chosen, each one reading its own figures, and beside them the tickets behind the figure that
 * was pressed. The days are in the address, so a link opens the same figures for whoever may see them; `zoneOf` is the product in whose time zone they are counted. Who builds it edits and deletes it
 * from here.
 */
const props = defineProps<{ dashboard: Dashboard; url: string; home: string; builds: boolean; zoneOf: string; lookup: Lookup }>();
const { t, locale } = useI18n();
const router = useRouter();
const api = useApi();

const { today, range, period } = useDashboardPeriod(computed(() => props.dashboard.periodDays));

const loadOf = (card: ReportCard) => (): Promise<ReportCardResult> => api<ReportCardResult>(`${props.url}/cards/${card.id}/result`, { query: { ...period.value } });
const keyOf = (card: ReportCard): string => [card.id, props.dashboard.version, period.value?.from, period.value?.to].join('|');

/** The figure whose tickets are beside the cards, and what gets the focus back when they close. */
const opened = ref<ReportOpened & { readonly card: ReportCard }>();
let openedFrom: HTMLElement | SVGElement | null = null;
function open(card: ReportCard, figure: ReportOpened): void {
  const focused = document.activeElement;
  openedFrom = focused instanceof HTMLElement || focused instanceof SVGElement ? focused : null;
  opened.value = { ...figure, card };
}
function close(): void {
  opened.value = undefined;
  void nextTick(() => openedFrom?.isConnected && openedFrom.focus());
}
watch([period, () => props.dashboard], () => (opened.value = undefined));
const fetchTickets = (cursor?: string): Promise<ReportCardTickets> =>
  api<ReportCardTickets>(`${props.url}/cards/${opened.value?.card.id}/tickets`, {
    query: { ...period.value, limit: 25, ...(opened.value?.group === undefined ? {} : { group: opened.value.group }), ...(cursor === undefined ? {} : { cursor }) },
  });

const removing = ref(false);
const busy = ref(false);
const refusal = ref('');
function askToRemove(): void {
  refusal.value = '';
  removing.value = true;
}
async function remove(): Promise<void> {
  busy.value = true;
  try {
    await api(props.url, { method: 'DELETE' });
    pushToast({ kind: 'success', message: t('analytics.dashboards.editor.removed') });
    removing.value = false;
    await router.push(props.home);
  } catch (failure) {
    refusal.value = problemCode(failure);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div
    class="dash"
    :class="{ 'dash--panel': opened }"
  >
    <ConfigPageAction v-if="builds">
      <div class="dash__actions">
        <UiButton
          variant="secondary"
          data-part="edit-dashboard"
          @click="router.push(`${home}/${dashboard.id}/edit`)"
        >
          {{ t('analytics.dashboards.editor.edit') }}
        </UiButton>
        <UiMenu
          variant="icon"
          part="dashboard-menu"
          haspopup="menu"
          panel-role="menu"
          layer
          focus-on-open
          :label="t('config.moreActionsOf', { name: dashboard.name })"
        >
          <template #trigger>
            <span aria-hidden="true">⋯</span>
          </template>
          <template #default="{ choose }">
            <div class="menu__items">
              <UiButton
                variant="quiet"
                role="menuitem"
                data-part="remove-dashboard"
                @click="choose(askToRemove)"
              >
                {{ t('analytics.dashboards.editor.remove') }}
              </UiButton>
            </div>
          </template>
        </UiMenu>
      </div>
    </ConfigPageAction>
    <ConfigDialog
      :open="removing"
      :title="t('analytics.dashboards.editor.removeTitle', { name: dashboard.name })"
      :submit-label="t('analytics.dashboards.editor.removeSubmit')"
      :busy="busy"
      :error="refusal"
      @submit="remove"
      @close="removing = false"
    >
      <p>{{ t('analytics.dashboards.editor.removeText') }}</p>
    </ConfigDialog>
    <div class="dash__main">
      <UiDateRange
        v-model="range"
        :label="t('analytics.dashboards.range.label')"
        open-end="today"
        :clearable="false"
        :max="today"
        :today="today"
        :hint="t('analytics.dashboards.range.hint', { product: zoneOf })"
        :error="period === undefined ? t('analytics.dashboards.range.invalid') : undefined"
        part="dashboard-range"
      />
      <UiState
        v-if="dashboard.cards.length === 0"
        kind="empty"
        :title="t('analytics.dashboards.noCards.title')"
        :description="t('analytics.dashboards.noCards.text')"
      />
      <div
        v-else-if="period"
        class="dash-grid"
      >
        <div
          class="dash-grid__cells"
          :style="gridStyle(dashboard.cards)"
        >
          <div
            v-for="card in dashboard.cards"
            :key="card.id"
            class="dash-grid__cell"
            :style="placeStyle(card.place)"
          >
            <DashboardCard
              :card="card"
              :load="loadOf(card)"
              :load-key="keyOf(card)"
              @open="(figure) => open(card, figure)"
            />
          </div>
        </div>
      </div>
    </div>
    <template v-if="opened && period">
      <UiResizeHandle
        class="dash__resize"
        name="dashboard"
        controls="dashboard-tickets"
        :min="20"
      />
      <ReportTicketsPanel
        id="dashboard-tickets"
        class="dash__tickets"
        :title="opened.card.title"
        :about="opened.about"
        :period="periodText(period, { t, locale })"
        :lookup="lookup"
        :fetch-page="fetchTickets"
        :load-key="`${opened.card.id}|${opened.group ?? ''}`"
        @close="close"
      />
    </template>
  </div>
</template>

<style scoped>
.dash {
  display: grid;
  align-items: start;
  gap: var(--space-5);
}

.dash__actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.dash__main {
  display: grid;
  gap: var(--space-5);
  min-inline-size: 0;
}

/* Under the width where the panel fits beside the cards, it is a sheet over them. */
.dash__resize {
  display: none;
}

.dash__tickets {
  position: fixed;
  z-index: 20;
  inset-block: 0;
  inset-inline-end: 0;
  inline-size: min(28rem, 100%);
  border-radius: 0;
}

/* On a phone it opens under the bar of the shell, which stays in sight. */
@media (max-width: 47.99rem) {
  .dash__tickets {
    inset-block-start: var(--topbar-height);
  }
}

@media (min-width: 80rem) {
  .dash--panel {
    grid-template-columns: minmax(0, 1fr) var(--panel-width, 24rem);
  }

  .dash--panel > .dash__main {
    grid-row: 1;
    grid-column: 1;
  }

  .dash__resize {
    --resize-offset: calc(var(--space-5) / -2);

    display: block;
    grid-row: 1;
    grid-column: 2;
  }

  .dash__tickets {
    position: sticky;
    z-index: auto;
    inset-block: var(--space-4) auto;
    grid-row: 1;
    grid-column: 2;
    inline-size: auto;
    max-block-size: calc(100dvh - var(--space-6));
    border-radius: var(--radius-card);
  }
}
</style>
