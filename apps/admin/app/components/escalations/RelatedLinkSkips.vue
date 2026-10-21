<script setup lang="ts">
import { ref, useId, watch } from 'vue';
import type { EscalationRelatedLinkSkip, RelatedTicket } from '@tasuke/sdk';
import { relatedTicketsUrl } from '../../utils/ticket-relations';

/**
 * The related tickets that were not linked when the ticket was escalated (ADR-0076 §2), each with its reason: the API sends them to the help desk only. The skips name tickets by id,
 * so their numbers are read from the related tickets of the origin ticket; one that is no longer related is named in general words, never by its id.
 */
const props = defineProps<{ originTicketId: string | undefined; skips: readonly EscalationRelatedLinkSkip[] }>();
const { t, te } = useI18n();
const api = useApi();
const headingId = useId();

const numbers = ref<Record<string, string>>({});
let generation = 0;
watch(
  () => props.originTicketId,
  async (originTicketId) => {
    const mine = ++generation;
    numbers.value = {};
    if (originTicketId === undefined) return;
    try {
      const answer = await api<{ items?: Pick<RelatedTicket, 'id' | 'number'>[] } | undefined>(relatedTicketsUrl(originTicketId));
      if (mine === generation) numbers.value = Object.fromEntries((answer?.items ?? []).map((item) => [item.id, item.number]));
    } catch {
      // The reasons are still worth reading without the numbers.
    }
  },
  { immediate: true },
);

const reasonOf = (reason: string): string => (te(`escalations.relatedSkips.reason.${reason}`) ? t(`escalations.relatedSkips.reason.${reason}`) : t('escalations.relatedSkips.reason.unknown'));
</script>

<template>
  <section
    class="skips"
    data-part="related-skips"
    :aria-labelledby="headingId"
  >
    <p
      :id="headingId"
      class="skips__title"
      data-part="related-skips-title"
    >
      {{ t('escalations.relatedSkips.title', { count: skips.length }, skips.length) }}
    </p>
    <p class="skips__hint">
      {{ t('escalations.relatedSkips.hint') }}
    </p>
    <ul class="skips__list">
      <li
        v-for="skip in skips"
        :key="skip.ticketId"
        :data-skipped-ticket="skip.ticketId"
      >
        <NuxtLink :to="`/inbox/${skip.ticketId}`">
          {{ numbers[skip.ticketId] ?? t('escalations.relatedSkips.unknownTicket') }}
        </NuxtLink>
        · {{ reasonOf(skip.reason) }}
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* Tickets that stayed out: the blocked ground, a dashed edge and sentences, never colour alone (DESIGN.md). */
.skips {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  background: var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.skips__title {
  margin: 0;
  font-weight: 600;
}

.skips__hint {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.skips__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-inline-start: var(--space-4);
  overflow-wrap: anywhere;
}
</style>
