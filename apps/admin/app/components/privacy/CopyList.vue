<script setup lang="ts">
import { placeWords } from '../../utils/external-copies';
import type { PlacedCopy } from '../../utils/external-copies';
import type { Destination } from '../../utils/privacy-requests';

/** ADR-0191 §7: where some copies are, each with its link when there is one. */
defineProps<{ destination: Destination; copies: readonly PlacedCopy[] }>();
const { t } = useI18n();
</script>

<template>
  <ul class="copies">
    <li
      v-for="(copy, index) in copies"
      :key="index"
      data-part="external-copy"
    >
      {{ placeWords(copy, destination, t) }}
      <a
        v-if="copy.url"
        :href="copy.url"
        target="_blank"
        rel="noopener noreferrer"
        :aria-label="t('privacy.external.openOf', { ticket: copy.ticketNumber })"
      >{{ t('privacy.external.open') }}</a>
    </li>
  </ul>
</template>

<style scoped>
.copies {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  font-size: var(--text-sm);
  list-style: none;
  overflow-wrap: anywhere;
}

.copies a {
  display: inline-flex;
  align-items: center;
  min-height: 1.5rem;
  margin-inline-start: var(--space-2);
  font-weight: 600;
  color: var(--color-action-text);
}

@media (max-width: 47.99rem) {
  .copies a {
    min-height: var(--tap);
  }
}
</style>
