<script setup lang="ts">
import { computed } from 'vue';
import { bandTone, waitSince } from '../../utils/triage';
import type { Priority } from '../../utils/triage';

/**
 * The signature of the panel: the priority code and the time since the last message, worn at the leading edge of a row and of the ticket header.
 * The only saturated color of a row. It repaints in place when the priority changes and never animates for attention. It is not a control.
 */
const props = defineProps<{ priority: Priority; lastMessageAt: string; now: number }>();
const { t } = useI18n();

const tone = computed(() => bandTone(props.priority));
const wait = computed(() => waitSince(props.lastMessageAt, props.now));
const description = computed(() =>
  t('tickets.band.description', { priority: t(`tickets.band.priority.${props.priority}`), wait: t(`tickets.band.waited.${wait.value.unit}`, { n: wait.value.count }, wait.value.count) }),
);
</script>

<template>
  <div
    class="band"
    :class="`band--${tone}`"
  >
    <span
      class="band__code"
      data-part="code"
      aria-hidden="true"
    >{{ t(`tickets.band.code.${priority}`) }}</span>
    <span
      class="band__wait"
      data-part="wait"
      aria-hidden="true"
    >{{ t(`tickets.band.wait.${wait.unit}`, { n: wait.count }) }}</span>
    <span class="sr-only">{{ description }}</span>
  </div>
</template>

<style scoped>
.band {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0;
  width: var(--band-width);
  min-height: 3.25rem;
  padding: var(--space-1);
  font-family: var(--font-band);
  font-variant-numeric: tabular-nums lining-nums;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  line-height: 1.05;
  transition:
    background-color var(--motion-quick) var(--ease),
    color var(--motion-quick) var(--ease);
}

.band__code {
  font-size: 1.25rem;
  font-weight: 700;
}

.band__wait {
  font-size: 0.9375rem;
  font-weight: 500;
}

.band--urgent {
  background: var(--triage-urgent);
  color: var(--triage-urgent-ink);
}

.band--high {
  background: var(--triage-high);
  color: var(--triage-high-ink);
}

.band--normal {
  background: var(--triage-normal);
  color: var(--triage-normal-ink);
}

.band--low {
  background: var(--triage-low);
  color: var(--triage-low-ink);
}
</style>
