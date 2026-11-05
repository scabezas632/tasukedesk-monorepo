<script setup lang="ts">
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';

/** What the shell has to say when something it depends on failed: who the agent is or their products could not be read, or signing out did not work. Always an alert, in words. */
defineProps<{ workspaceError?: unknown; logoutFailed: boolean }>();
defineEmits<{ retry: [] }>();
const { t, te } = useI18n();
</script>

<template>
  <div
    v-if="workspaceError || logoutFailed"
    class="alerts"
  >
    <UiNotice
      v-if="workspaceError"
      tone="error"
    >
      {{ t(problemMessageKey(problemCode(workspaceError), (key) => te(key))) }}
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="retry"
          @click="$emit('retry')"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiNotice>
    <UiNotice
      v-if="logoutFailed"
      tone="error"
      data-testid="logout-error"
    >
      {{ t('shell.logoutFailed') }}
    </UiNotice>
  </div>
</template>

<style scoped>
.alerts {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4) 0;
}
</style>
