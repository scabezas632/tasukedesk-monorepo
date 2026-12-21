<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue';
import type { AgentPreferences } from '@tasuke/sdk';
import { useAgentPreferences } from '../../composables/useAgentPreferences';
import { useEscalationScreen } from '../../composables/useEscalationScreen';
import { useMediaQuery } from '../../composables/useMediaQuery';
import { useProductDirectories } from '../../composables/useProductDirectories';
import { countWords } from '../../utils/escalation-counts';
import { ESCALATION_TABS } from '../../utils/escalation-query';
import type { EscalationScreen } from '../../utils/escalation-query';
import { problemCode } from '../../utils/problem';
import type { QueueTab } from '../../utils/queue-tab';
import { pushToast } from '../../utils/toasts';
import LayoutToggle from '../inbox/LayoutToggle.vue';
import SortSelect from '../inbox/SortSelect.vue';
import ViewMenu from '../inbox/ViewMenu.vue';
import QueueFrame from '../queue/QueueFrame.vue';
import QueueTabs from '../queue/QueueTabs.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';
import EscalationBoard from './EscalationBoard.vue';
import EscalationFilters from './EscalationFilters.vue';
import EscalationTable from './EscalationTable.vue';

/**
 * A screen of escalations with the design of the inbox (ADR-0161): «Derivaciones», the queue of the teams the agent reads in the product (`queue`), and «Mis derivaciones», those of the tickets of their help desk
 * in every product (`mine`), whose rows name their product and take their teams and people from its own directory. The head says how the list is shown (the layout, its order, the density of the table), the line under
 * it what it lists, and the table has a tab per state on its sheet while the board has a column (`useEscalationScreen` holds all of it).
 */
const props = defineProps<{ screen: EscalationScreen }>();
const { t } = useI18n();
const { agent, productList } = useWorkspace();
const { lookup, ready } = useDirectory();
/** The time every SLA badge reads, so they all age together (ADR-0058 §6). */
const now = useNow();
const phone = useMediaQuery('(max-width: 47.99rem)'); // the order is in the head of the page, except on a phone, where it is the first row of the sheet of filters
const { teams, allowed, filters, setFilters, clearFilters, filtered, layout, table, setLayout, sort, sorts, heads, orderBy, tickets, store, board, moves, counts, onScreen } = useEscalationScreen(props.screen);

const mine = computed(() => props.screen === 'mine');
const { lookups } = useProductDirectories(computed(() => (mine.value ? onScreen.value.map((item) => item.productId) : [])));
const productName = (id: string): string | undefined => productList.value.find((product) => product.id === id)?.name;
const shown = computed(() => ready.value && agent.value !== undefined && allowed.value);

const { preferences, save } = useAgentPreferences();
/** ADR-0161 §2: the density of the table is the one of the inbox, a preference of the profile: it changes at once, and goes back when the API refuses it. */
function setDensity(next: AgentPreferences['inboxDensity']): void {
  save({ inboxDensity: next }).catch(() => pushToast({ kind: 'error', message: t('shell.preferenceNotSaved') }));
}

const tabs = computed(() => ESCALATION_TABS.map((id): QueueTab => ({ id, label: id === 'open' ? t('escalations.tabs.open') : t(`escalations.state.${id}`), ...countWords(counts.value?.tab(id), t) })));
function chooseTab(id: string): void {
  const state = ESCALATION_TABS.find((tab) => tab === id);
  if (state !== undefined) void setFilters({ ...filters.value, state });
}

const loading = computed(() => store.value === undefined || store.value.state.status === 'idle' || store.value.state.status === 'loading');
/** The table is what shows, with placeholders or rows, and not a state that says the list is empty or could not be read. */
const tableShown = computed(() => loading.value || (store.value?.state.status === 'ready' && onScreen.value.length > 0));
/** Why a list with no filter is empty: the state of its tab has none, or there is nothing open. */
const empty = computed(() => {
  const { state } = filters.value;
  if (table.value && state !== 'open') return { pose: 'searching', title: t('escalations.empty.state.title', { state: t(`escalations.state.${state}`) }), description: t('escalations.empty.state.text') } as const;
  return { pose: 'inbox-zero', title: t(`escalations.empty.${props.screen}.title`), description: t(`escalations.empty.${props.screen}.text`) } as const;
});

/** A state replaces the table and what had the focus in it is gone: the focus goes to the action of that state, or to the tab on screen when it has none. Focus anywhere else stays. */
const root = useTemplateRef<HTMLElement>('root');
watch(tableShown, async (now) => {
  if (now || root.value?.querySelector('.queue-table')?.contains(document.activeElement) !== true) return;
  await nextTick();
  (root.value?.querySelector<HTMLElement>('.state button:not(:disabled)') ?? root.value?.querySelector<HTMLElement>('[data-part="status-tabs"] [aria-pressed="true"]'))?.focus();
});
</script>

<template>
  <div
    ref="root"
    class="escalation-view"
  >
    <QueueFrame
      :title="t(`escalations.${screen}.title`)"
      :note="mine && shown ? t('escalations.mine.context') : undefined"
    >
      <template
        v-if="shown"
        #tools
      >
        <LayoutToggle
          :layout="layout"
          :label="t('escalations.layout.label')"
          @update:layout="setLayout"
        />
        <SortSelect
          v-if="!phone"
          class="escalation-view__sort"
          :sort="sort"
          :options="sorts"
          @update:sort="orderBy"
        />
        <ViewMenu
          v-if="!phone && table"
          :density="preferences.inboxDensity"
          @update:density="setDensity"
        />
      </template>
      <UiState
        v-if="!ready || agent === undefined"
        kind="loading"
        :title="t('common.loading')"
      />
      <UiState
        v-else-if="!allowed"
        kind="empty"
        pose="at-work"
        :title="t(mine ? 'escalations.mine.noHelpDesk.title' : 'escalations.queue.noTeams.title')"
        :description="t(mine ? 'escalations.mine.noHelpDesk.text' : 'escalations.queue.noTeams.text')"
      />
      <template v-else>
        <EscalationFilters
          :screen="screen"
          :filters="filters"
          :tabs="table"
          :teams="teams"
          :sla-counts="{ breached: counts?.breached.value, atRisk: counts?.atRisk.value }"
          :order="phone ? { sort, options: sorts } : undefined"
          @update:filters="setFilters"
        />
        <EscalationBoard
          v-if="board && moves"
          :board="board"
          :moves="moves"
          :tickets="tickets"
          :lookup="lookup"
          :lookups="mine ? lookups : undefined"
          :now="now"
          :variant="screen"
          :me="agent"
          :product-name="productName"
          :breached-of="counts?.breachedOf"
        >
          <template #empty>
            <UiState
              v-if="filtered"
              kind="empty"
              pose="searching"
              :title="t('escalations.empty.filtered.title')"
              :description="t('escalations.empty.filtered.text')"
            >
              <template #actions>
                <UiButton
                  variant="secondary"
                  @click="clearFilters()"
                >
                  {{ t('inbox.filters.clear') }}
                </UiButton>
              </template>
            </UiState>
            <UiState
              v-else
              kind="empty"
              v-bind="empty"
            />
          </template>
        </EscalationBoard>
        <template v-else-if="moves">
          <UiNotice
            v-if="store?.state.refreshFailed"
            tone="warning"
            class="escalation-view__stale"
          >
            {{ t('inbox.stale') }}
          </UiNotice>
          <!-- The words stay for screen readers; what shows is the frame of the list, so nothing moves when the rows arrive. -->
          <div
            v-if="loading"
            class="sr-only"
          >
            <UiState
              kind="loading"
              :title="t(`escalations.${screen}.loading`)"
            />
          </div>
          <EscalationTable
            :data-part="mine ? 'my-escalations' : 'escalation-queue'"
            :items="onScreen"
            :tickets="tickets"
            :lookup="lookup"
            :lookups="mine ? lookups : undefined"
            :now="now"
            :variant="screen"
            :moves="moves"
            :me="agent"
            :label="mine ? t('escalations.mine.title') : undefined"
            :product-name="productName"
            :heads="heads"
            :loading="loading"
            :density="preferences.inboxDensity"
            @order="orderBy"
          >
            <template #top>
              <QueueTabs
                :label="t('escalations.tabs.label')"
                :tabs="tabs"
                :current="filters.state === 'closed' ? undefined : filters.state"
                :none="t('escalations.tabs.closed')"
                @choose="chooseTab"
              />
            </template>
            <template
              v-if="!tableShown"
              #instead
            >
              <UiState
                v-if="store?.state.status === 'error'"
                kind="error"
                pose="fixing"
                :code="problemCode(store.state.error)"
              >
                <template #actions>
                  <UiButton
                    variant="secondary"
                    @click="store.load()"
                  >
                    {{ t('common.retry') }}
                  </UiButton>
                </template>
              </UiState>
              <UiState
                v-else-if="filtered"
                kind="empty"
                pose="searching"
                :title="t('escalations.empty.filtered.title')"
                :description="t('escalations.empty.filtered.text')"
              >
                <template #actions>
                  <UiButton
                    variant="secondary"
                    @click="clearFilters()"
                  >
                    {{ t('inbox.filters.clear') }}
                  </UiButton>
                </template>
              </UiState>
              <UiState
                v-else
                kind="empty"
                v-bind="empty"
              />
            </template>
          </EscalationTable>
          <div
            v-if="tableShown && store && (store.state.hasMore || store.state.loadMoreError)"
            class="escalation-view__more"
          >
            <UiState
              v-if="store.state.loadMoreError"
              kind="error"
              :code="problemCode(store.state.loadMoreError)"
            />
            <UiButton
              v-if="store.state.hasMore"
              variant="secondary"
              data-part="load-more"
              :busy="store.state.loadingMore"
              @click="store.loadMore()"
            >
              {{ t('escalations.queue.loadMore') }}
            </UiButton>
          </div>
        </template>
      </template>
    </QueueFrame>
  </div>
</template>

<style scoped>
.escalation-view {
  min-width: 0;
}

/* The order leaves the head as soon as the screen is a phone, before the media query of the script removes it: the head never pushes the page wider for a frame. */
@media (max-width: 47.99rem) {
  .escalation-view__sort {
    display: none;
  }
}

.escalation-view__stale {
  margin: var(--space-3) var(--space-4);
}

.escalation-view__more {
  display: grid;
  justify-items: center;
  padding: var(--space-4);
}
</style>
