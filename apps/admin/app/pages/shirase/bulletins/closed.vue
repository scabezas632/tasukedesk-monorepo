<script setup lang="ts">
import { computed } from 'vue';
import type { BulletinSummary } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import QueueMore from '../../../components/queue/QueueMore.vue';
import { affectedLine } from '../../../utils/bulletins';
import { formatDateTime } from '../../../utils/format';
import { createPagedList } from '../../../utils/paged-list';
import { problemCode } from '../../../utils/problem';

/** ADR-0173 §2: the closed bulletins, newest first, read as one scrolls (ADR-0171). */
const { t, locale } = useI18n();
useHead({ title: () => t('shirase.bulletins.closedTitle') });
const api = useApi();
const list = createPagedList<BulletinSummary>({ api, url: '/api/bulletins/closed', limit: 30 });
void list.load();
const paging = computed(() => ({ hasMore: list.state.nextCursor !== null, loadingMore: list.state.loadingMore, refreshing: false, loadMoreError: list.state.loadMoreError }));
/** What it affects and, of an incident somebody said it of, how many did. */
const note = ({ components, affectedCount }: BulletinSummary): string =>
  [affectedLine(components), affectedCount ? t('shirase.bulletins.affected.count', { count: affectedCount }, affectedCount) : ''].filter(Boolean).join('. ');
const state = computed(() => (list.state.status === 'ready' ? 'ready' : list.state.status === 'error' ? 'error' : 'loading'));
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
    <p
      v-if="list.state.items.length === 0"
      class="cfg-muted"
    >
      {{ t('shirase.bulletins.noneClosed') }}
    </p>
    <ul
      v-else
      class="cfg-card closed"
    >
      <li
        v-for="bulletin in list.state.items"
        :key="bulletin.id"
        class="closed__row"
        data-part="closed-item"
      >
        <div class="closed__words">
          <p class="cfg-strong">
            {{ bulletin.title }}
          </p>
          <p class="cfg-muted">
            {{ note(bulletin) }}
          </p>
          <p
            v-if="bulletin.closedAt"
            class="cfg-muted"
          >
            {{ t(`shirase.bulletins.closedOn.${bulletin.kind}`, { date: formatDateTime(bulletin.closedAt, locale) }) }}
          </p>
        </div>
        <NuxtLink
          class="closed__open"
          :to="`/shirase/bulletins/${bulletin.id}`"
        >
          {{ t('shirase.bulletins.openIt') }}
        </NuxtLink>
      </li>
    </ul>
    <QueueMore
      :list="paging"
      @load-more="list.loadMore()"
    />
  </ConfigPage>
</template>

<style scoped>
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

.closed__open {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 600;
  color: var(--color-action-text);
}
</style>
