<script setup lang="ts">
import type { TicketListItem } from '@tasuke/sdk';
import { ticketPath } from '../../utils/ticket-links';
import { ticketSubject } from '../../utils/ticket-people';

/** One linked ticket: its number, what it is about and its status, all a link to it. */
defineProps<{ ticket: TicketListItem; status: string; product?: string }>();
const { t } = useI18n();
</script>

<template>
  <li
    class="linked"
    data-part="linked-ticket"
  >
    <NuxtLink
      class="linked__link"
      :to="ticketPath(ticket.id)"
    >
      <span class="linked__number">{{ ticket.number }}</span>
      <span class="linked__about">
        <span class="linked__subject">{{ ticketSubject(ticket, t) }}</span>
        <span
          v-if="product"
          class="linked__product"
        >{{ product }}</span>
      </span>
      <span class="linked__status">{{ status }}</span>
    </NuxtLink>
  </li>
</template>

<style scoped>
.linked + .linked {
  border-block-start: 1px solid var(--color-line);
}

.linked__link {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  min-height: var(--tap);
  padding-block: var(--space-2);
  color: inherit;
  text-decoration: none;
}

.linked__link:hover .linked__subject {
  text-decoration: underline;
}

.linked__number {
  flex: none;
  font-size: var(--text-sm);
  font-weight: 700;
}

.linked__about {
  display: grid;
  flex: 1 1 auto;
  min-width: 0;
}

.linked__subject {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}

.linked__product,
.linked__status {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.linked__status {
  flex: none;
}
</style>
