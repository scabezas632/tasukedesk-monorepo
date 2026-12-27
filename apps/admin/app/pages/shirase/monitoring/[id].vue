<script setup lang="ts">
import { computed } from 'vue';
import ConnectionView from '../../../components/shirase/monitoring/ConnectionView.vue';
import MonitoringPage from '../../../components/shirase/monitoring/MonitoringPage.vue';
import { useMonitoringConnection } from '../../../composables/useMonitoring';
import { useNow } from '../../../composables/useNow';
import { usePolling } from '../../../composables/usePolling';
import { lastSeenWords } from '../../../utils/monitoring';
import { problemCode } from '../../../utils/problem';

/** ADR-0173 §6: the page of a connection. It stays fresh like the queues: it is where one looks whether the tool gets through. */
const { t, locale } = useI18n();
const { me, agent } = useWorkspace();
const { data, error, refresh, actions } = useMonitoringConnection(String(useRoute().params.id));
const now = useNow();
usePolling(() => void refresh(), 30_000);
const title = computed(() => data.value?.name ?? t('shirase.monitoring.page.loadingTitle'));
useHead({ title: () => title.value });
const seen = computed(() => {
  if (!data.value) return undefined;
  const { lastSignalAt } = data.value;
  return lastSignalAt === null ? t('shirase.monitoring.page.noSignal') : t('shirase.monitoring.page.lastSignal', { when: lastSeenWords(lastSignalAt, now.value, locale.value, t) });
});
const failure = computed<unknown>(() => (data.value ? undefined : (error.value ?? me.error.value)));
const state = computed(() => {
  if (failure.value !== undefined && failure.value !== null) return 'error';
  return data.value && agent.value ? 'ready' : 'loading';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), refresh()]);
</script>

<template>
  <MonitoringPage
    :title="title"
    :aside="seen"
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <ConnectionView
      v-if="data"
      :key="data.id"
      :connection="data"
      :administers="agent?.platformAdmin === true"
      :now="now"
      :actions="actions"
    />
  </MonitoringPage>
</template>
