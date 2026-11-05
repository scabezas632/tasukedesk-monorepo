<script setup lang="ts">
import { computed } from 'vue';
import { bandTone, waitSince } from '../../utils/triage';
import type { Priority } from '../../utils/triage';

/**
 * The priority of a ticket as a strip of washi tape: flat colour, slightly translucent, with zig-zag cut ends, carrying the priority code and the time since the last message. It sits at the leading edge of a
 * row and in the ticket header, repaints in place when the priority changes and never animates for attention. The tape form is reserved for priority. It is not a control. With `mark` it is the small mark of an
 * option, whose own word says the priority: only the code, as generated content, so the text of the option stays its name; it then needs no message times.
 */
const props = withDefaults(defineProps<{ priority: Priority; lastMessageAt?: string; now?: number; mark?: boolean }>(), { lastMessageAt: '', now: 0, mark: false });
const { t } = useI18n();

const tone = computed(() => bandTone(props.priority));
const wait = computed(() => waitSince(props.lastMessageAt, props.now));
const description = computed(() =>
  t('tickets.tape.description', { priority: t(`tickets.tape.priority.${props.priority}`), wait: t(`tickets.tape.waited.${wait.value.unit}`, { n: wait.value.count }, wait.value.count) }),
);
</script>

<template>
  <div
    class="tape"
    :class="[`tape--${tone}`, { 'tape--mark': mark }]"
    :data-code="mark ? t(`tickets.tape.code.${priority}`) : undefined"
  >
    <template v-if="!mark">
    <span
      class="tape__code"
      data-part="code"
      aria-hidden="true"
    >{{ t(`tickets.tape.code.${priority}`) }}</span>
    <span
      class="tape__wait"
      data-part="wait"
      aria-hidden="true"
    >{{ t(`tickets.tape.wait.${wait.unit}`, { n: wait.count }) }}</span>
    <span class="sr-only">{{ description }}</span>
    </template>
  </div>
</template>

<style scoped>
.tape {
  --tape-notch: 0.3125rem;
  display: inline-flex;
  align-items: baseline;
  justify-content: center;
  gap: 0.375rem;
  min-width: var(--tape-min, 4.25rem);
  padding: 0.25rem calc(var(--tape-notch) + 0.4375rem);
  font-family: var(--font-title);
  font-size: var(--tape-size, 0.75rem);
  font-variant-numeric: tabular-nums lining-nums;
  line-height: 1.2;
  white-space: nowrap;
  color: var(--tape-ink);
  /* Flat and slightly translucent: the grid shows through, the text stays above 4.5:1 (tokens.css). Both ends are cut in a zig-zag of two teeth. */
  background: color-mix(in srgb, var(--tape-color) calc(var(--tape-alpha) * 100%), transparent);
  clip-path: polygon(
    0 0,
    100% 0,
    calc(100% - var(--tape-notch)) 25%,
    100% 50%,
    calc(100% - var(--tape-notch)) 75%,
    100% 100%,
    0 100%,
    var(--tape-notch) 75%,
    0 50%,
    var(--tape-notch) 25%
  );
  transition:
    background-color var(--motion-quick) var(--ease),
    color var(--motion-quick) var(--ease);
}

.tape--mark {
  --tape-min: 3.625rem;
  --tape-size: 0.6875rem;
  padding-block: 0.1875rem;
  font-weight: 800;
  letter-spacing: 0.02em;
}

.tape--mark::before {
  content: attr(data-code);
  content: attr(data-code) / '';
}

.tape__code {
  font-weight: 800;
  letter-spacing: 0.02em;
}

.tape__wait {
  font-weight: 700;
  opacity: 0.85;
}

.tape--urgent {
  --tape-color: var(--triage-urgent);
  --tape-ink: var(--triage-urgent-ink);
}

.tape--high {
  --tape-color: var(--triage-high);
  --tape-ink: var(--triage-high-ink);
}

.tape--normal {
  --tape-color: var(--triage-normal);
  --tape-ink: var(--triage-normal-ink);
}

.tape--low {
  --tape-color: var(--triage-low);
  --tape-ink: var(--triage-low-ink);
}
</style>
