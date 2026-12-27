<script setup lang="ts">
import type { MonitoringConnectionList } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import MonitoringConnections from '../../../components/shirase/monitoring/MonitoringConnections.vue';
import UiNotice from '../../../components/ui/UiNotice.vue';
import { useKept, useKeptPage } from '../../../composables/useBulletins';
import { useNow } from '../../../composables/useNow';
import { usePolling } from '../../../composables/usePolling';
import { displayTimeZone } from '../../../utils/format';
import { startOfToday } from '../../../utils/monitoring';

/** ADR-0173 §6: Shirase › «Monitoreo». It refreshes itself like the other lists, keeping what is on screen, and saying so, when a reading fails. */
const { t } = useI18n();
useHead({ title: () => t('shirase.monitoring.title') });
const { agent } = useWorkspace();
const api = useApi();
const now = useNow();
const connections = useKept(() =>
  api<MonitoringConnectionList>(`/api/monitoring/connections?ignoredSince=${encodeURIComponent(startOfToday(Date.now(), displayTimeZone()))}`),
);
const { state, code, stale, retry } = useKeptPage(connections);
usePolling(() => void connections.refresh(), 30_000);
</script>

<template>
  <ConfigPage
    :title="t('shirase.monitoring.title')"
    :description="t('shirase.monitoring.description')"
    product-name=""
    :state="state"
    :code="code"
    @retry="retry"
  >
    <UiNotice
      v-if="stale"
      tone="warning"
      data-part="stale"
    >
      {{ t('inbox.stale') }}
    </UiNotice>
    <MonitoringConnections
      v-if="connections.data.value"
      :items="connections.data.value.items"
      :administers="agent?.platformAdmin === true"
      :now="now"
    />
  </ConfigPage>
</template>
