<script setup lang="ts">
import type { RenderedCannedResponseSkippedItem } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';

/** The files a quick reply could not bring into the draft (ADR-0078 §7), each with the reason in words: held by the scanner, a composer without files, no right to upload, gone. */
defineProps<{ items: readonly RenderedCannedResponseSkippedItem[] }>();
const emit = defineEmits<{ dismiss: [] }>();
const { t, te } = useI18n();

const reason = (code: string): string => t(te(`tickets.quickReplies.skipped.${code}`) ? `tickets.quickReplies.skipped.${code}` : 'tickets.quickReplies.skipped.UNKNOWN');
</script>

<template>
  <div
    v-if="items.length > 0"
    class="qr-skipped"
    role="status"
    data-part="quick-reply-skipped"
  >
    <p class="qr-skipped__title">
      {{ t('tickets.quickReplies.skipped.title') }}
    </p>
    <ul class="qr-skipped__list">
      <li
        v-for="(item, index) in items"
        :key="`${index}-${item.fileName}`"
      >
        {{ t('tickets.quickReplies.skipped.item', { name: item.fileName, reason: reason(item.reason) }) }}
      </li>
    </ul>
    <UiButton
      variant="quiet"
      @click="emit('dismiss')"
    >
      {{ t('tickets.quickReplies.skipped.dismiss') }}
    </UiButton>
  </div>
</template>

<style scoped>
.qr-skipped {
  display: grid;
  justify-items: start;
  gap: var(--space-1);
  padding: var(--space-2);
  font-size: var(--text-xs);
  background: var(--color-surface-sunken);
  color: var(--color-ink);
  border-radius: var(--radius-sm);
}

.qr-skipped__title {
  font-weight: 700;
}

.qr-skipped__list {
  margin: 0;
  padding-inline-start: var(--space-4);
}

.qr-skipped__list li {
  overflow-wrap: anywhere;
}
</style>
