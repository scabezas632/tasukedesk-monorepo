<script setup lang="ts">
import { computed } from 'vue';
import ConnectionView from '../../../components/shirase/monitoring/ConnectionView.vue';
import MonitoringPage from '../../../components/shirase/monitoring/MonitoringPage.vue';
import { useKeptPage } from '../../../composables/useBulletins';
import { useMonitoringConnection } from '../../../composables/useMonitoring';
import { useNow } from '../../../composables/useNow';
import { usePolling } from '../../../composables/usePolling';
import { lastSeenWords } from '../../../utils/monitoring';

/** ADR-0173 §6: the page of a connection. It stays fresh like the queues: it is where one looks whether the tool gets through. */
const { t, locale } = useI18n();
const { agent } = useWorkspace();
const connection = useMonitoringConnection(String(useRoute().params.id));
const { data, actions } = connection;
const { state, code, stale, retry } = useKeptPage(connection);
const now = useNow();
usePolling(() => void connection.refresh(), 30_000);
const title = computed(() => data.value?.name ?? t('shirase.monitoring.page.loadingTitle'));
useHead({ title: () => title.value });
const seen = computed(() => {
  if (!data.value) return undefined;
  const { lastSignalAt } = data.value;
  return lastSignalAt === null ? t('shirase.monitoring.page.noSignal') : t('shirase.monitoring.page.lastSignal', { when: lastSeenWords(lastSignalAt, now.value, locale.value, t) });
});
</script>

<template>
  <MonitoringPage
    :title="title"
    :aside="seen"
    :state="state"
    :code="code"
    @retry="retry"
  >
    <ConnectionView
      v-if="data"
      :key="data.id"
      :connection="data"
      :administers="agent?.platformAdmin === true"
      :now="now"
      :stale="stale"
      :actions="actions"
    />
  </MonitoringPage>
</template>
