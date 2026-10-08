<script setup lang="ts">
import { isView } from '../../utils/navigation';

definePageMeta({ validate: (route) => isView(route.params.view) });

const { t } = useI18n();
const { view } = useWorkspace();
</script>

<template>
  <div class="queue">
    <h1>{{ view ? t(`shell.queue.${view}`) : '' }}</h1>
  </div>
</template>

<style scoped>
.queue {
  padding: var(--space-5);
}
</style>
