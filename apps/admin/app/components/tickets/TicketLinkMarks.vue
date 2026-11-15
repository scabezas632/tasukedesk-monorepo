<script setup lang="ts">
import type { TicketLinkMark } from '../../utils/ticket-links';

/**
 * Links to other tickets in words (ADR-0095 section 5): «Movido a XYZ-12», «copiado de ABC-77». A ticket the agent may open is a link; one they cannot read is its number alone,
 * since opening it would answer 404 (ADR-0017). Presentational: the marks come from `ticketLinkMarks` or `messageLinkMarks`.
 */
withDefaults(defineProps<{ marks: readonly TicketLinkMark[]; part?: string; label?: string }>(), { part: 'ticket-links', label: undefined });
const { t } = useI18n();
</script>

<template>
  <p
    v-if="marks.length > 0"
    class="marks"
    :data-part="part"
    :aria-label="label"
  >
    <span
      v-for="mark in marks"
      :key="mark.key"
      class="marks__item"
      data-part="ticket-link"
    >
      <NuxtLink
        v-if="mark.to !== undefined"
        class="marks__link"
        :to="mark.to"
      >{{ t(mark.key, { number: mark.number }) }}</NuxtLink>
      <template v-else>{{ t(mark.key, { number: mark.number }) }}</template>
    </span>
  </p>
</template>

<style scoped>
.marks {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.marks__link {
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 0.15em;
}
</style>
