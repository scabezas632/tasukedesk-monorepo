<script setup lang="ts">
import { computed } from 'vue';
import type { TicketDependencyOriginOrigin } from '@tasuke/sdk';
import { ticketPath } from '../../utils/ticket-links';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0110 §2, §4: a dependent (INTERNAL) ticket says where it came from: the number and product of the origin ticket, and who answers for it now (its interlocutor, computed live).
 * The number links to the origin ticket only for who also reads it (`ticket` is there); the rest of the team sees nothing more of it.
 */
const props = defineProps<{ origin: NonNullable<TicketDependencyOriginOrigin> }>();
const { t } = useI18n();

/** The sentence with the number set apart, wherever the language puts it, so the number alone is the link. */
const NUMBER_MARK = '\u0000';
const parts = computed(() => {
  const [before = '', after = ''] = t('internalRequests.origin.text', { number: NUMBER_MARK, product: props.origin.productName, name: props.origin.interlocutor.displayName }).split(NUMBER_MARK);
  return { before, after };
});
</script>

<template>
  <UiNotice
    tone="fact"
    flush
    data-part="dependency-origin"
  >
    {{ parts.before }}<NuxtLink
      v-if="origin.ticket"
      class="origin__link"
      data-part="dependency-origin-link"
      :to="ticketPath(origin.ticket.ticketId)"
    >{{ origin.number }}</NuxtLink><span v-else>{{ origin.number }}</span>{{ parts.after }}
  </UiNotice>
</template>

<style scoped>
.origin__link {
  color: var(--color-link);
  font-weight: var(--font-weight-medium);
  text-decoration: underline;
}
</style>
