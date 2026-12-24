<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue';
import { landingPath } from '../utils/applications';

/** How long `/` waits for `GET /v1/me` before it lands on the inbox anyway: the root never stays an empty page. */
const LANDING_WAIT_MS = 5_000;

/**
 * ADR-0102 §5.2: `/` lands on the agent's initial view, read from `GET /v1/me` (shared with the layout by its key), or on the inbox when there is none, it is not one
 * they may see, or the read fails. A read nothing started is started here; one that has not answered after `LANDING_WAIT_MS` lands on the inbox. The address is
 * replaced (once), so the back button does not return here. Who only has a role in Dojo lands there (ADR-0170 §9).
 */
const { me, agent } = useWorkspace();
let landed = false;
const land = (path: string): void => {
  if (landed) return;
  landed = true;
  clearTimeout(wait);
  void navigateTo(path, { replace: true });
};
const wait = setTimeout(() => land(landingPath(undefined)), LANDING_WAIT_MS);
onBeforeUnmount(() => clearTimeout(wait));
watch(
  () => me.status.value,
  (status) => {
    if (status === 'idle') void me.refresh();
    if (status === 'success' || status === 'error') land(landingPath(agent.value));
  },
  { immediate: true },
);
</script>

<template>
  <div />
</template>
