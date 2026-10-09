<script setup lang="ts">
import { computed } from 'vue';
import { problemMessageKey } from '../../utils/problem';
import UiTasu from './UiTasu.vue';
import type { TasuPose } from './UiTasu.vue';

/**
 * Loading, empty and error in one voice. An error is always a sentence chosen by its API code (never `title` or `detail`), with a hatch so that it is not only a color. A page-level state can
 * carry Tasu (`pose`) for the key moments: the art is decorative, the title and the sentence beside it are the message.
 */
const props = defineProps<{ kind: 'loading' | 'empty' | 'error'; title?: string; description?: string; code?: string; pose?: TasuPose }>();
const { t, te } = useI18n();

const message = computed(() => (props.kind === 'error' ? t(problemMessageKey(props.code ?? 'UNKNOWN', (key) => te(key))) : (props.description ?? '')));
</script>

<template>
  <div
    class="state"
    :class="[`state--${kind}`, { 'state--pose': pose }]"
    :role="kind === 'error' ? 'alert' : kind === 'loading' ? 'status' : undefined"
    :aria-busy="kind === 'loading' ? 'true' : undefined"
  >
    <UiTasu
      v-if="pose"
      :pose="pose"
    />
    <div class="state__body">
      <p
        v-if="title"
        class="state__title"
      >{{ title }}</p>
      <p
        v-if="message"
        class="state__text"
      >{{ message }}</p>
      <div
        v-if="$slots.actions"
        class="state__actions"
      >
        <slot name="actions" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-5);
  padding: var(--space-5) var(--space-4);
  max-inline-size: 36rem;
}

.state__body {
  display: grid;
  flex: 1 1 14rem;
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
}

.state__title {
  font-family: var(--font-title);
  font-size: var(--text-lg);
  font-weight: 800;
}

.state__text {
  color: var(--color-ink-muted);
}

.state--error {
  background: var(--hatch), var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-md);
}

/* With Tasu beside it the error is a white card with the dashed edge: the hatch would run behind the mascot. The words and the edge still say it is not a normal state. */
.state--error.state--pose {
  background: var(--color-surface);
}

.state--error .state__text {
  color: var(--color-ink);
  font-weight: 600;
}

.state__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-2);
}
</style>
