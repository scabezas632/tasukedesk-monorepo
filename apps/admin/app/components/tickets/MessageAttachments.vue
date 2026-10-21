<script setup lang="ts">
import type { Attachment } from '@tasuke/sdk';
import { computed } from 'vue';
import { attachmentUrl, formatBytes, isDownloadable, isExpired, isPreviewable } from '../../utils/attachments';

/**
 * The files of a message (ADR-0049): each one downloads through the BFF with the agent's session, never from the API or the store; a raster image shows a small
 * preview through the same route. A file nobody scanned says so; one the scanner holds back is shown blocked, with no link. An expired one (ADR-0072 §8)
 * is not listed yet: it has no name and nothing to download.
 */
const props = defineProps<{ ticketId: string; attachments: readonly Attachment[] }>();
const { t, locale } = useI18n();
const kept = computed(() => props.attachments.filter((attachment) => !isExpired(attachment)));
</script>

<template>
  <ul
    v-if="kept.length > 0"
    class="attached"
    :aria-label="t('tickets.attachments.ofMessage')"
    data-part="message-attachments"
  >
    <li
      v-for="attachment in kept"
      :key="attachment.id"
      class="attached__item"
    >
      <img
        v-if="isPreviewable(attachment)"
        class="attached__thumb"
        :src="attachmentUrl(ticketId, attachment.id, true)"
        :alt="t('tickets.attachments.preview', { name: attachment.filename })"
        loading="lazy"
        data-part="attachment-thumbnail"
      >
      <a
        v-if="isDownloadable(attachment)"
        class="attached__link"
        :href="attachmentUrl(ticketId, attachment.id)"
        :download="attachment.filename"
        data-part="attachment-download"
      >{{ attachment.filename }}</a>
      <span
        v-else
        class="attached__blocked"
        data-part="attachment-blocked"
      >{{ attachment.filename }} · {{ t(`tickets.attachments.scan.${attachment.scanStatus}`) }}</span>
      <span class="attached__meta">{{ formatBytes(attachment.size, locale) }}<template v-if="attachment.scanStatus === 'NOT_SCANNED' && !attachment.derived"> · {{ t('tickets.attachments.notScanned') }}</template></span>
      <span
        v-if="attachment.derived"
        class="attached__meta"
        data-part="attachment-derived"
      >{{ t('tickets.attachments.derived') }}</span>
    </li>
  </ul>
</template>

<style scoped>
.attached {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: var(--space-2) 0 0;
  padding: 0;
  list-style: none;
}

.attached__item {
  display: grid;
  gap: var(--space-1);
  max-width: 100%;
  padding: var(--space-2);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.attached__thumb {
  display: block;
  max-width: 160px;
  max-height: 120px;
  object-fit: contain;
}

.attached__link,
.attached__blocked {
  overflow-wrap: anywhere;
  font-size: var(--text-sm);
}

.attached__meta {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
