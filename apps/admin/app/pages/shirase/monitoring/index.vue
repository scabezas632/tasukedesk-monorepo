<script setup lang="ts">
import { computed, reactive } from 'vue';
import type { MonitoringConnectionList } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import MonitoredServices from '../../../components/shirase/monitoring/MonitoredServices.vue';
import MonitoringConnections from '../../../components/shirase/monitoring/MonitoringConnections.vue';
import UiNotice from '../../../components/ui/UiNotice.vue';
import UiTabs from '../../../components/ui/UiTabs.vue';
import { useKept, useKeptPage } from '../../../composables/useBulletins';
import { useMonitoredServices } from '../../../composables/useMonitoring';
import { useNow } from '../../../composables/useNow';
import { usePolling } from '../../../composables/usePolling';
import { displayTimeZone } from '../../../utils/format';
import { inUse, MONITORING_PATH, SERVICES_TAB, startOfToday } from '../../../utils/monitoring';

/**
 * ADR-0173 §6, §7: Shirase › «Monitoreo», the connections and the services, a tab each. It refreshes itself like the other lists, keeping what is on screen, and saying so, when a reading
 * fails. Each tab has its own state: not being able to read the services does not hide the connections.
 */
const { t } = useI18n();
useHead({ title: () => t('shirase.monitoring.title') });
const { agent } = useWorkspace();
const api = useApi();
const route = useRoute();
const router = useRouter();
const now = useNow();
const connections = useKept(() =>
  api<MonitoringConnectionList>(`/api/monitoring/connections?ignoredSince=${encodeURIComponent(startOfToday(Date.now(), displayTimeZone()))}`),
);
const { services, catalog, refresh, actions } = useMonitoredServices();
usePolling(() => void Promise.all([connections.refresh(), refresh()]), 30_000);

const tabs = computed(() => [
  { id: 'connections', label: t('shirase.monitoring.tabs.connections'), count: connections.data.value && inUse(connections.data.value.items).length },
  { id: SERVICES_TAB, label: t('shirase.monitoring.tabs.services'), count: services.data.value?.items.length },
]);
const tab = computed(() => (route.query.tab === SERVICES_TAB ? 1 : 0));
const pages = [reactive(useKeptPage(connections)), reactive(useKeptPage(services, catalog))] as const;
const page = computed(() => pages[tab.value]);
/** It replaces the address instead of adding to the history: «back» leaves the page. */
function select(id: string): void {
  if (id !== tabs.value[tab.value]?.id) void router.replace({ path: MONITORING_PATH, query: id === SERVICES_TAB ? { tab: id } : {} });
}
</script>

<template>
  <ConfigPage
    :title="t('shirase.monitoring.title')"
    :description="t('shirase.monitoring.description')"
    product-name=""
    :state="page.state"
    :code="page.code"
    @retry="page.retry()"
  >
    <template #controls>
      <UiTabs
        :tabs="tabs"
        :model-value="tabs[tab]!.id"
        :label="t('shirase.monitoring.tabs.label')"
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
      <UiNotice
        v-if="page.stale"
        tone="warning"
        data-part="stale"
      >
        {{ t('inbox.stale') }}
      </UiNotice>
      <MonitoredServices
        v-if="tab === 1"
        :services="services.data.value!.items"
        :catalog="catalog.data.value!"
        :now="now"
        :actions="actions"
      />
      <MonitoringConnections
        v-else
        :items="connections.data.value!.items"
        :administers="agent?.platformAdmin === true"
        :now="now"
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
</style>
