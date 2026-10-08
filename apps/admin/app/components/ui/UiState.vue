<script setup lang="ts">
import { computed } from 'vue';
import { problemMessageKey } from '../../utils/problem';

/** Loading, empty and error in one voice. An error is always a sentence chosen by its API code (never `title` or `detail`), with a hatch so that it is not only a color. */
const props = defineProps<{ kind: 'loading' | 'empty' | 'error'; title?: string; description?: string; code?: string }>();
const { t, te } = useI18n();

const message = computed(() => (props.kind === 'error' ? t(problemMessageKey(props.code ?? 'UNKNOWN', (key) => te(key))) : (props.description ?? '')));
</script>

<template>
  <div
    class="state"
    :class="`state--${kind}`"
    :role="kind === 'error' ? 'alert' : kind === 'loading' ? 'status' : undefined"
    :aria-busy="kind === 'loading' ? 'true' : undefined"
  >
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
</template>

<style scoped>
.state {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  padding: var(--space-5) var(--space-4);
  max-inline-size: 36rem;
}

.state__title {
  font-size: var(--text-md);
  font-weight: 600;
}

.state__text {
  color: var(--color-ink-muted);
}

.state--error {
  background: var(--hatch), var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-md);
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
