<script setup lang="ts">
import { computed } from 'vue';
import type { ReportDashboardList } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../../components/config/ConfigPageAction.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import UiState from '../../../components/ui/UiState.vue';
import { buildsDashboards } from '../../../utils/navigation';
import { problemCode } from '../../../utils/problem';
import { MAX_DASHBOARDS } from '../../../utils/report-draft';

/**
 * «Producto › Tableros» (ADR-0192): the report dashboards of a product that the agent's role reaches. The API leaves out the others, so nobody learns that one exists. Who builds them, a supervisor and
 * above, is also told whom each one is for.
 */
const { t } = useI18n();
const router = useRouter();
const api = useApi();
const { agent } = useWorkspace();
const { productId, productName, state, code, retry } = useConfigScreen({ entitled: 'member' });
const builds = computed(() => agent.value !== undefined && buildsDashboards(agent.value, productId.value));

const ready = computed(() => state.value === 'ready' && productId.value !== undefined);
const { data: list, error, refresh } = useAsyncData(
  () => `report-dashboards-${productId.value ?? 'none'}`,
  () => (ready.value ? api<ReportDashboardList>(`/api/products/${productId.value}/report-dashboards`) : Promise.resolve(null)),
  { watch: [productId, ready] },
);
const forbidden = computed(() => ({ title: t('analytics.dashboards.notMember.title'), text: t('analytics.dashboards.notMember.text', { product: productName.value }) }));
useHead({ title: () => t('analytics.dashboards.title') });
</script>

<template>
  <ConfigPage
    section="reports"
    :title="t('analytics.dashboards.title')"
    :description="t('analytics.dashboards.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    :forbidden="forbidden"
    @retry="retry().then(() => refresh())"
  >
    <ConfigPageAction v-if="builds && list">
      <UiButton
        data-part="new-dashboard"
        :blocked="list.items.length >= MAX_DASHBOARDS"
        :blocked-reason="t('analytics.dashboards.editor.limit', { count: MAX_DASHBOARDS })"
        @click="router.push('/product/dashboards/new')"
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
      :title="t('analytics.dashboards.none.title')"
      :description="t(builds ? 'analytics.dashboards.none.builder' : 'analytics.dashboards.none.reader', { product: productName })"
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
          :to="`/product/dashboards/${dashboard.id}`"
          data-part="dashboard"
        >
          <span class="dashboards__name">{{ dashboard.name }}</span>
          <span class="dashboards__facts">
            {{ t('analytics.dashboards.cards', { count: dashboard.cardCount }, dashboard.cardCount) }} · {{ t('analytics.dashboards.lastDays', { count: dashboard.periodDays }, dashboard.periodDays) }}
          </span>
          <span
            v-if="builds"
            class="dashboards__facts"
          >{{ t(`analytics.dashboards.seenBy.${dashboard.minimumRole}`) }}</span>
        </NuxtLink>
      </li>
    </ul>
  </ConfigPage>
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
