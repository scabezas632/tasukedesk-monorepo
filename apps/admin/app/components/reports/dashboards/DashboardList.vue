<script setup lang="ts" generic="Item extends { readonly id: string; readonly name: string; readonly cardCount: number; readonly periodDays: number }">
import { problemCode } from '../../../utils/problem';
import { MAX_DASHBOARDS } from '../../../utils/report-draft';
import ConfigPageAction from '../../config/ConfigPageAction.vue';
import UiButton from '../../ui/UiButton.vue';
import UiState from '../../ui/UiState.vue';

/**
 * The report dashboards at `url` that the agent reaches, those of a product or those of several (ADR-0192 §4, §8), each one a link to its page under `home`. The API leaves out the others, so nobody
 * learns that one exists. Who builds them may start another; `factsOf` says what else each one tells.
 */
const props = defineProps<{ url: string; home: string; builds: boolean; limit: string; none: { readonly title: string; readonly text: string }; factsOf: (item: Item) => readonly string[] }>();
const { t } = useI18n();
const router = useRouter();
const api = useApi();
const { data: list, error, refresh } = useAsyncData(
  () => `report-dashboards-${props.url}`,
  () => api<{ items: Item[] }>(props.url),
  { watch: [() => props.url] },
);
</script>

<template>
  <ConfigPageAction v-if="builds && list">
    <UiButton
      data-part="new-dashboard"
      :blocked="list.items.length >= MAX_DASHBOARDS"
      :blocked-reason="limit"
      @click="router.push(`${home}/new`)"
    >
      {{ t('analytics.dashboards.editor.new') }}
    </UiButton>
  </ConfigPageAction>
  <UiState
    v-if="error"
    kind="error"
    :code="problemCode(error)"
  >
    <template #actions>
      <UiButton
        variant="secondary"
        @click="refresh()"
      >
        {{ t('common.retry') }}
      </UiButton>
    </template>
  </UiState>
  <UiState
    v-else-if="!list"
    kind="loading"
    :title="t('common.loading')"
  />
  <UiState
    v-else-if="list.items.length === 0"
    kind="empty"
    :title="none.title"
    :description="none.text"
  />
  <ul
    v-else
    class="dashboards"
  >
    <li
      v-for="dashboard in list.items"
      :key="dashboard.id"
    >
      <NuxtLink
        class="cfg-card dashboards__one"
        :to="`${home}/${dashboard.id}`"
        data-part="dashboard"
      >
        <span class="dashboards__name">{{ dashboard.name }}</span>
        <span class="dashboards__facts">
          {{ t('analytics.dashboards.cards', { count: dashboard.cardCount }, dashboard.cardCount) }} · {{ t('analytics.dashboards.lastDays', { count: dashboard.periodDays }, dashboard.periodDays) }}
        </span>
        <span
          v-for="fact in factsOf(dashboard)"
          :key="fact"
          class="dashboards__facts"
        >{{ fact }}</span>
      </NuxtLink>
    </li>
  </ul>
</template>

<style scoped>
.dashboards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(20rem, 100%), 1fr));
  gap: var(--space-4);
  margin: 0;
  padding: 0;
  list-style: none;
}

.dashboards__one {
  display: grid;
  align-content: start;
  gap: var(--space-1);
  block-size: 100%;
  color: var(--color-ink);
  text-decoration: none;
}

.dashboards__name {
  font-family: var(--font-title);
  font-size: var(--text-md);
  font-weight: 700;
  color: var(--color-action-text);
  overflow-wrap: anywhere;
}

.dashboards__one:hover .dashboards__name {
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.dashboards__facts {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
