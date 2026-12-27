<script setup lang="ts">
import { computed, watch } from 'vue';
import type { BulletinSummary } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import QueueMore from '../../../components/queue/QueueMore.vue';
import ShiraseLink from '../../../components/shirase/ShiraseLink.vue';
import UiTabs from '../../../components/ui/UiTabs.vue';
import { useBulletinBoard } from '../../../composables/useBulletins';
import { useNow } from '../../../composables/useNow';
import { alertedLine, bulletinTitle, discardedLine } from '../../../utils/bulletin-alerts';
import { affectedLine, bulletinPath, CLOSED_PATH, countedWords, DISCARDED_TAB } from '../../../utils/bulletins';
import { formatDateTime } from '../../../utils/format';
import { createPagedList } from '../../../utils/paged-list';
import { problemCode } from '../../../utils/problem';

/** ADR-0173 §2, §6: what is over, newest first, read as one scrolls (ADR-0171): the bulletins that were closed, and the drafts that never became one. A tab each, which the address names. */
const PUBLISHED_TAB = 'published';
const { t, locale } = useI18n();
useHead({ title: () => t('shirase.bulletins.closedTitle') });
const api = useApi();
const route = useRoute();
const router = useRouter();
const now = useNow();
/** Only for how many there are of each: the lists are read without it. */
const board = useBulletinBoard();
const tabs = computed(() => [
  { id: PUBLISHED_TAB, label: t('shirase.bulletins.closedTabs.published'), count: board.data.value?.closedCount },
  { id: DISCARDED_TAB, label: t('shirase.bulletins.closedTabs.discarded'), count: board.data.value?.discardedCount },
]);
const tab = computed(() => (route.query.tab === DISCARDED_TAB ? 1 : 0));
const lists = ['/api/bulletins/closed', '/api/bulletins/discarded'].map((url) => createPagedList<BulletinSummary>({ api, url, limit: 30 }));
const list = computed(() => lists[tab.value]!);
watch(
  list,
  (opened) => {
    if (opened.state.status === 'idle') void opened.load();
  },
  { immediate: true },
);
/** It replaces the address instead of adding to the history: «back» leaves the page. */
function select(id: string): void {
  if (id !== tabs.value[tab.value]?.id) void router.replace({ path: CLOSED_PATH, query: id === DISCARDED_TAB ? { tab: id } : {} });
}

const paging = computed(() => {
  const { nextCursor, loadingMore, loadMoreError } = list.value.state;
  return { hasMore: nextCursor !== null, loadingMore, refreshing: false, loadMoreError };
});
const state = computed(() => (list.value.state.status === 'ready' || list.value.state.status === 'error' ? list.value.state.status : 'loading'));
const saying = computed(() => ({ t, locale: locale.value, now: now.value }));
/** What each was about, what is counted of it (who said it affects them and its linked tickets, or the alerts that left it), and how it ended. */
const rows = computed(() =>
  list.value.state.items.map((bulletin) => ({
    id: bulletin.id,
    title: bulletinTitle(bulletin, t),
    about: [affectedLine(bulletin.components), countedWords(bulletin, t), bulletin.discarded && bulletin.alerts && alertedLine(bulletin.alerts, saying.value)].filter(Boolean).join('. '),
    end: discardedLine(bulletin, saying.value) ?? (bulletin.closedAt && t(`shirase.bulletins.closedOn.${bulletin.kind}`, { date: formatDateTime(bulletin.closedAt, locale.value) })),
  })),
);
</script>

<template>
  <ConfigPage
    :title="t('shirase.bulletins.closedTitle')"
    product-name=""
    :state="state"
    :code="state === 'error' ? problemCode(list.state.error) : undefined"
    :breadcrumb="{ label: t('shirase.bulletins.title'), to: '/shirase/bulletins' }"
    @retry="list.load()"
  >
    <template #controls>
      <UiTabs
        :tabs="tabs"
        :model-value="tabs[tab]!.id"
        :label="t('shirase.bulletins.closedTabs.label')"
        @update:model-value="select"
      >
        <template #default="{ index }">
          {{ tabs[index]!.label }}<span
            v-if="tabs[index]!.count !== undefined"
            class="count"
          >{{ ` ${tabs[index]!.count}` }}</span>
        </template>
      </UiTabs>
    </template>
    <div
      class="panel"
      role="tabpanel"
      :aria-label="tabs[tab]!.label"
    >
      <p
        v-if="rows.length === 0"
        class="cfg-muted"
      >
        {{ t(tab === 1 ? 'shirase.bulletins.noneDiscarded' : 'shirase.bulletins.noneClosed') }}
      </p>
      <ul
        v-else
        class="cfg-card closed"
      >
        <li
          v-for="row in rows"
          :key="row.id"
          class="closed__row"
          :data-part="tab === 1 ? 'discarded-item' : 'closed-item'"
        >
          <div class="closed__words">
            <p class="cfg-strong">
              {{ row.title }}
            </p>
            <p
              v-if="row.about"
              class="cfg-muted"
            >
              {{ row.about }}
            </p>
            <p
              v-if="row.end"
              class="cfg-muted"
            >
              {{ row.end }}
            </p>
          </div>
          <ShiraseLink :to="bulletinPath(row.id)">
            {{ t('shirase.bulletins.openIt') }}
          </ShiraseLink>
        </li>
      </ul>
      <QueueMore
        :list="paging"
        @load-more="list.loadMore()"
      />
    </div>
  </ConfigPage>
</template>

<style scoped>
.panel {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.count {
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--color-ink-muted);
}

.closed {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.closed__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-3) var(--space-4);
}

.closed__row + .closed__row {
  border-top: 1px solid var(--color-line);
}

.closed__words {
  flex: 1 1 14rem;
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
