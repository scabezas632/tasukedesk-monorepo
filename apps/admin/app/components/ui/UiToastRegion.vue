<script setup lang="ts">
import UiIcon from './UiIcon.vue';
import { dismissToast, toasts } from '../../utils/toasts';

/** Where the toasts appear. Each one carries its own live role (status for what worked, alert for what failed), so the container is not a live region: nesting them reads twice. */
const { t } = useI18n();
</script>

<template>
  <div class="toasts">
    <TransitionGroup name="toast">
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="toast"
        :class="`toast--${toast.kind}`"
        :role="toast.kind === 'error' ? 'alert' : 'status'"
      >
        <div class="toast__words">
          <strong
            v-if="toast.title"
            class="toast__title"
          >{{ toast.title }}</strong>
          <span>{{ toast.message }}</span>
        </div>
        <button
          class="toast__close"
          type="button"
          :aria-label="t('common.dismiss')"
          @click="dismissToast(toast.id)"
        >
          <UiIcon
            name="x"
            :size="16"
          />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toasts {
  position: fixed;
  inset-block-end: var(--space-4);
  inset-inline: var(--space-4);
  z-index: 50;
  display: grid;
  justify-items: end;
  gap: var(--space-2);
  pointer-events: none;
}

.toast {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  max-inline-size: 28rem;
  padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4);
  color: var(--color-toast-ink);
  background: var(--color-ink);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
  pointer-events: auto;
}

.toast--error {
  color: var(--color-ink);
  background: var(--color-error-bg);
  border: 2px solid var(--color-error-line);
}

.toast__words {
  display: grid;
  overflow-wrap: anywhere;
}

.toast__title {
  font-weight: 700;
}

.toast__close {
  display: grid;
  place-items: center;
  flex: none;
  width: 2rem;
  height: 2rem;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.toast-enter-active,
.toast-leave-active {
  transition:
    opacity var(--motion-pane) var(--ease),
    transform var(--motion-pane) var(--ease);
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(0.5rem);
}
</style>
