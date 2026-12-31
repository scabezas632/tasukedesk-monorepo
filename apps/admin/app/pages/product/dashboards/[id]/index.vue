<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { ReportCard, ReportCardResult, ReportCardTickets, ReportDashboard } from '@tasuke/sdk';
import ConfigDialog from '../../../../components/config/ConfigDialog.vue';
import ConfigPage from '../../../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../../../components/config/ConfigPageAction.vue';
import DashboardCard from '../../../../components/reports/dashboards/DashboardCard.vue';
import ReportTicketsPanel from '../../../../components/reports/dashboards/ReportTicketsPanel.vue';
import UiButton from '../../../../components/ui/UiButton.vue';
import UiDateRange from '../../../../components/ui/UiDateRange.vue';
import UiMenu from '../../../../components/ui/UiMenu.vue';
import UiResizeHandle from '../../../../components/ui/UiResizeHandle.vue';
import UiState from '../../../../components/ui/UiState.vue';
import { useDashboardPeriod } from '../../../../composables/useDashboardPeriod';
import { createLookup } from '../../../../utils/directory';
import { buildsDashboards } from '../../../../utils/navigation';
import { problemCode } from '../../../../utils/problem';
import { periodText } from '../../../../utils/report-results';
import type { ReportOpened } from '../../../../utils/report-results';
import { pushToast } from '../../../../utils/toasts';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
definePageMeta({ validate: (route) => typeof route.params.id === 'string' && UUID.test(route.params.id) });

/**
 * One report dashboard of a product (ADR-0192): its cards for the days chosen, each one reading its own figures, and beside them the tickets behind the figure that was pressed. The days are in the
 * address, so a link opens the same figures for whoever may see them. A dashboard above the agent's role answers as one that does not exist. Who builds them, a supervisor and above, edits and deletes it
 * from here.
 */
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const api = useApi();
const { agent } = useWorkspace();
const { productId, productName, directory, state: screenState, code: screenCode, retry } = useConfigScreen({ entitled: 'member' });
const id = computed(() => String(route.params.id));
const base = computed(() => `/api/products/${productId.value}/report-dashboards/${id.value}`);
const ready = computed(() => screenState.value === 'ready' && productId.value !== undefined);

const { data: dashboard, error, refresh } = useAsyncData(
  () => `report-dashboard-${productId.value ?? 'none'}-${id.value}`,
  () => (ready.value ? api<ReportDashboard>(base.value) : Promise.resolve(null)),
  { watch: [base, ready] },
);
const gone = computed(() => ['REPORT_DASHBOARD_NOT_FOUND', 'NOT_FOUND'].includes(problemCode(error.value)));
const state = computed(() => (screenState.value !== 'ready' ? screenState.value : error.value && !gone.value ? 'error' : dashboard.value || gone.value ? 'ready' : 'loading'));
const code = computed(() => screenCode.value ?? (error.value ? problemCode(error.value) : undefined));

const { today, range, period } = useDashboardPeriod(computed(() => dashboard.value?.periodDays ?? 30));
const lookup = computed(() => createLookup(directory.value));

const loadOf = (card: ReportCard) => (): Promise<ReportCardResult> => api<ReportCardResult>(`${base.value}/cards/${card.id}/result`, { query: { ...period.value } });
const keyOf = (card: ReportCard): string => [card.id, dashboard.value?.version, period.value?.from, period.value?.to].join('|');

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
watch([period, dashboard], () => (opened.value = undefined));
const fetchTickets = (cursor?: string): Promise<ReportCardTickets> =>
  api<ReportCardTickets>(`${base.value}/cards/${opened.value?.card.id}/tickets`, {
    query: { ...period.value, limit: 25, ...(opened.value?.group === undefined ? {} : { group: opened.value.group }), ...(cursor === undefined ? {} : { cursor }) },
  });

const builds = computed(() => agent.value !== undefined && buildsDashboards(agent.value, productId.value));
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
    await api(base.value, { method: 'DELETE' });
    pushToast({ kind: 'success', message: t('analytics.dashboards.editor.removed') });
    removing.value = false;
    await router.push('/product/dashboards');
  } catch (failure) {
    refusal.value = problemCode(failure);
  } finally {
    busy.value = false;
  }
}

const forbidden = computed(() => ({ title: t('analytics.dashboards.notMember.title'), text: t('analytics.dashboards.notMember.text', { product: productName.value }) }));
const title = computed(() => dashboard.value?.name ?? t('analytics.dashboards.title'));
useHead({ title });
</script>

<template>
  <ConfigPage
    section="reports"
    :title="title"
    :product-name="productName"
    :state="state"
    :code="code"
    :forbidden="forbidden"
    :breadcrumb="{ to: '/product/dashboards', label: t('analytics.dashboards.title') }"
    @retry="retry().then(() => refresh())"
  >
    <UiState
      v-if="gone"
      kind="empty"
      :title="t('analytics.dashboards.gone.title')"
      :description="t('analytics.dashboards.gone.text')"
    />
    <div
      v-else-if="dashboard"
      class="dash"
      :class="{ 'dash--panel': opened }"
    >
      <ConfigPageAction v-if="builds">
        <div class="dash__actions">
          <UiButton
            variant="secondary"
            data-part="edit-dashboard"
            @click="router.push(`/product/dashboards/${id}/edit`)"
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
          :hint="t('analytics.dashboards.range.hint', { product: productName })"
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
          class="dash__cards"
        >
          <DashboardCard
            v-for="card in dashboard.cards"
            :key="card.id"
            :card="card"
            :load="loadOf(card)"
            :load-key="keyOf(card)"
            :class="{ 'dash__card--full': card.width === 'FULL' }"
            @open="(figure) => open(card, figure)"
          />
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
  </ConfigPage>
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
  container-type: inline-size;
}

.dash__cards {
  display: grid;
  gap: var(--space-4);
  min-inline-size: 0;
}

/* The width of the cards, not of the window: the tickets beside them take a part of it. Two still fit on a laptop, so the chart that was pressed stays where it was. */
@container (min-width: 46rem) {
  .dash__cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dash__card--full {
    grid-column: 1 / -1;
  }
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
