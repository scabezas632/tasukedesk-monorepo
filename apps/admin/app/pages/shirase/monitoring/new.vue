<script setup lang="ts">
import { computed } from 'vue';
import ConnectTool from '../../../components/shirase/monitoring/ConnectTool.vue';
import MonitoringPage from '../../../components/shirase/monitoring/MonitoringPage.vue';
import { toolFrom } from '../../../utils/monitoring';
import { problemCode } from '../../../utils/problem';

/** ADR-0173 §6: the guided page that connects a tool, `?tool=` choosing it. Only the administrator of the organization connects one. */
const { t } = useI18n();
useHead({ title: () => t('shirase.monitoring.connect') });
const { me, agent } = useWorkspace();
const tool = toolFrom(useRoute().query.tool);
const state = computed(() => {
  if (!agent.value) return me.error.value ? 'error' : 'loading';
  return agent.value.platformAdmin === true ? 'ready' : 'forbidden';
});
</script>

<template>
  <MonitoringPage
    :title="t('shirase.monitoring.connect')"
    :state="state"
    :code="state === 'error' ? problemCode(me.error.value) : undefined"
    @retry="me.refresh()"
  >
    <ConnectTool :tool="tool" />
  </MonitoringPage>
</template>
