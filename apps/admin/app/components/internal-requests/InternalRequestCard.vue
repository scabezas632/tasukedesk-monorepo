<script setup lang="ts">
import { computed } from 'vue';
import type { TicketDependency } from '@tasuke/sdk';
import { dependencyStateKey } from '../../utils/internal-requests';
import { formatDateTime } from '../../utils/format';
import { ticketPath } from '../../utils/ticket-links';
import { waitSince } from '../../utils/triage';

/**
 * One request to another product, as the origin ticket shows it (ADR-0110 §4, §5): the product, the number and subject of its ticket, its state by category («Esperando tu respuesta»
 * when it waits on this side), and who opened it and when. Its conversation and composer are in its tab of the activity (`InternalRequestTab`). An agent who cannot read the
 * dependent ticket sees its number and product alone.
 */
const props = withDefaults(defineProps<{ dependency: TicketDependency; openerName: string; now: number; headingLevel?: 3 | 4 }>(), { headingLevel: 4 });
const { t, locale } = useI18n();

const readable = computed(() => props.dependency.subject !== null || props.dependency.statusCategory !== null || props.dependency.messages.length > 0);
const stateKey = computed(() => dependencyStateKey(props.dependency));
const opened = computed(() => {
  const wait = waitSince(props.dependency.openedAt, props.now);
  return t('internalRequests.card.opened', { name: props.openerName, time: t(`tickets.tape.waited.${wait.unit}`, { n: wait.count }, wait.count) });
});
const product = computed(() => props.dependency.productName);
</script>

<template>
  <article
    class="request"
    :data-dependency-id="dependency.ticketId"
    :data-state="stateKey === undefined ? 'unknown' : dependency.statusCategory ?? 'unknown'"
    :aria-label="t('internalRequests.card.label', { number: dependency.number, product })"
  >
    <header class="request__head">
      <span
        class="request__product"
        data-part="request-product"
      >{{ product }}</span>
      <component
        :is="`h${headingLevel}`"
        class="request__title"
      >
        <NuxtLink
          v-if="readable"
          class="request__number"
          data-part="request-number"
          :to="ticketPath(dependency.ticketId)"
        >
          {{ dependency.number }}
        </NuxtLink>
        <span
          v-else
          class="request__number"
          data-part="request-number"
        >{{ dependency.number }}</span>
        <span
          v-if="dependency.subject"
          class="request__subject"
          data-part="request-subject"
        >{{ dependency.subject }}</span>
      </component>
      <span
        v-if="stateKey"
        class="request__state"
        data-part="request-state"
        :data-waiting="dependency.statusCategory === 'WAITING_CUSTOMER' && !dependency.discarded ? 'true' : undefined"
      >{{ t(stateKey) }}</span>
    </header>
    <p
      class="request__meta"
      data-part="request-opened"
      :title="formatDateTime(dependency.openedAt, locale)"
    >
      {{ opened }}
    </p>
  </article>
</template>

<style scoped>
.request {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-card);
}

.request__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
}

/* The product of the dependency, a badge: its name in words, set apart from the number by its edge. */
.request__product {
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.request__title {
  display: inline-flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  font-size: var(--text-md);
}

.request__number {
  font-weight: 600;
}

a.request__number {
  color: var(--color-link);
  text-decoration: underline;
}

.request__subject {
  overflow-wrap: anywhere;
}

/* The state in words in a box; waiting on this side is washed too, never by color alone. */
.request__state {
  margin-inline-start: auto;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  white-space: nowrap;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.request__state[data-waiting='true'] {
  background: var(--color-warning-bg);
}

.request__meta {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
