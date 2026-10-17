<script setup lang="ts">
import type { ContactAddressBounce } from '@tasuke/sdk';
import { bounceReasonKey } from '../../utils/delivery';
import { formatDate } from '../../utils/format';

/**
 * ADR-0061 §8: an earlier e-mail to the ticket's contact bounced. It says why and when, never the address (the agents do not see it, ADR-0057), and it only warns:
 * whoever shows it keeps sending as it is. Used by the ticket and by its reply composer.
 */
defineProps<{ bounce: ContactAddressBounce }>();
const { t, locale } = useI18n();
</script>

<template>
  <p
    class="bounce-notice"
    role="status"
    data-part="address-bounced"
  >
    {{ t('tickets.addressBounced', { reason: t(bounceReasonKey(bounce.code) ?? 'tickets.delivery.bounce.OTHER'), date: formatDate(bounce.bouncedAt, locale) }) }}
  </p>
</template>

<style scoped>
.bounce-notice {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border-inline-start: 3px solid var(--triage-urgent);
  background: var(--color-surface);
  font-size: var(--text-sm);
}
</style>
