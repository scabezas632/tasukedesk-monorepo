<script setup lang="ts">
import { watch } from 'vue';
import { initialViewPath } from '../utils/initial-view';

/**
 * ADR-0102 §5.2: `/` lands on the agent's initial view, read from `GET /v1/me` (shared with the layout by its key), or on the inbox when there is none, it is not one
 * they may see, or the read fails. The address is replaced, so the back button does not return here.
 */
const { me, agent } = useWorkspace();
watch(
  () => me.status.value,
  (status) => {
    if (status === 'success' || status === 'error') void navigateTo(initialViewPath(agent.value?.preferences?.initialView), { replace: true });
  },
  { immediate: true },
);
</script>

<template>
  <div />
</template>
