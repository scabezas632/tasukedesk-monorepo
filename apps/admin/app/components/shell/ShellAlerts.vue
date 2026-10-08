<script setup lang="ts">
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';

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
    <div
      v-if="workspaceError"
      class="alert"
      role="alert"
    >
      <p>{{ t(problemMessageKey(problemCode(workspaceError), (key) => te(key))) }}</p>
      <UiButton
        variant="secondary"
        data-part="retry"
        @click="$emit('retry')"
      >
        {{ t('common.retry') }}
      </UiButton>
    </div>
    <p
      v-if="logoutFailed"
      class="alert"
      role="alert"
      data-testid="logout-error"
    >
      {{ t('shell.logoutFailed') }}
    </p>
  </div>
</template>

<style scoped>
.alerts {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4) 0;
}

.alert {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  background: var(--hatch), var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-md);
}
</style>
