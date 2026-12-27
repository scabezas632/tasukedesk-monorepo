<script setup lang="ts">
import { computed } from 'vue';
import type { MonitoringConnectionList } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import MonitoringConnections from '../../../components/shirase/monitoring/MonitoringConnections.vue';
import { useKept } from '../../../composables/useBulletins';
import { useNow } from '../../../composables/useNow';
import { usePolling } from '../../../composables/usePolling';
import { displayTimeZone } from '../../../utils/format';
import { startOfToday } from '../../../utils/monitoring';
import { problemCode } from '../../../utils/problem';

/** ADR-0173 §6: Shirase › «Monitoreo». It refreshes itself like the other lists, keeping what is on screen when a reading fails. */
const { t } = useI18n();
useHead({ title: () => t('shirase.monitoring.title') });
const { me, agent } = useWorkspace();
const api = useApi();
const now = useNow();
const { data, error, refresh } = useKept(() =>
  api<MonitoringConnectionList>(`/api/monitoring/connections?ignoredSince=${encodeURIComponent(startOfToday(Date.now(), displayTimeZone()))}`),
);
usePolling(() => void refresh(), 30_000);

const failure = computed<unknown>(() => (data.value ? undefined : (error.value ?? me.error.value)));
const state = computed(() => {
  if (failure.value !== undefined && failure.value !== null) return 'error';
  return data.value && agent.value ? 'ready' : 'loading';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), refresh()]);
</script>

<template>
  <ConfigPage
    :title="t('shirase.monitoring.title')"
    :description="t('shirase.monitoring.description')"
    product-name=""
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <MonitoringConnections
      v-if="data"
      :items="data.items"
      :administers="agent?.platformAdmin === true"
      :now="now"
    />
  </ConfigPage>
</template>
