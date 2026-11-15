<script setup lang="ts">
import type { Attachment } from '@tasuke/sdk';
import { reactive } from 'vue';
import { attachmentUrl, downloadAttachment, formatBytes, isDownloadable, isExpired, isPreviewable } from '../../utils/attachments';
import { formatDate } from '../../utils/format';
import { problemMessageKey } from '../../utils/problem';

/**
 * The files of a message (ADR-0049): each one downloads through the BFF with the agent's session, never from the API or the store; a raster image shows a small
 * preview through the same route. A file nobody scanned says so; one the scanner holds back is shown blocked, with no link. An expired one (ADR-0072 §8) keeps its
 * place as «Adjunto expirado», with its type and size, no name and nothing to open. A file whose retention runs out between the read and the click answers 410
 * ATTACHMENT_EXPIRED: the download says why, under the file, instead of saving a broken one.
 */
const props = defineProps<{ ticketId: string; attachments: readonly Attachment[] }>();
const { t, te, locale } = useI18n();

/** The words of a failed download, per file; a preview that cannot load is dropped instead of showing a broken image. */
const failures = reactive(new Map<string, string>());
const brokenPreviews = reactive(new Set<string>());

async function download(attachment: Attachment): Promise<void> {
  failures.delete(attachment.id);
  const outcome = await downloadAttachment(attachmentUrl(props.ticketId, attachment.id), attachment.filename ?? attachment.id);
  if (!outcome.ok) failures.set(attachment.id, t(problemMessageKey(outcome.code, (key) => te(key))));
}
</script>

<template>
  <ul
    v-if="attachments.length > 0"
    class="attached"
    :aria-label="t('tickets.attachments.ofMessage')"
    data-part="message-attachments"
  >
    <template
      v-for="attachment in attachments"
      :key="attachment.id"
    >
      <li
        v-if="isExpired(attachment)"
        class="attached__item attached__item--expired"
        :title="t('tickets.attachments.expiredOn', { date: formatDate(attachment.expiredAt ?? '', locale) })"
        data-part="attachment-expired"
      >
        <span class="attached__expired">{{ t('tickets.attachments.expired') }}</span>
        <span class="attached__meta">{{ attachment.contentType }} · {{ formatBytes(attachment.size, locale) }}</span>
      </li>
      <!-- ADR-0095 section 4: a file of a moved ticket whose bytes are still being copied: its name and «Copiando…», nothing to open yet. -->
      <li
        v-else-if="attachment.copying"
        class="attached__item"
        data-part="attachment-copying"
      >
        <span class="attached__blocked">{{ attachment.filename }} · {{ t('tickets.attachments.copying') }}</span>
        <span class="attached__meta">{{ formatBytes(attachment.size, locale) }}</span>
      </li>
      <li
        v-else
        class="attached__item"
      >
        <img
          v-if="isPreviewable(attachment) && !brokenPreviews.has(attachment.id)"
          class="attached__thumb"
          :src="attachmentUrl(ticketId, attachment.id, true)"
          :alt="t('tickets.attachments.preview', { name: attachment.filename })"
          loading="lazy"
          data-part="attachment-thumbnail"
          @error="brokenPreviews.add(attachment.id)"
        >
        <a
          v-if="isDownloadable(attachment)"
          class="attached__link"
          :href="attachmentUrl(ticketId, attachment.id)"
          :download="attachment.filename"
          data-part="attachment-download"
          @click.prevent="download(attachment)"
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
        <span
          v-if="failures.has(attachment.id)"
          class="attached__error"
          role="alert"
          data-part="attachment-error"
        >{{ failures.get(attachment.id) }}</span>
      </li>
    </template>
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

/* ADR-0072 §8: an expired file is absent, not pressable: the blocked ground and a dashed control edge like any blocked state, muted words, no link (DESIGN.md). */
.attached__item--expired {
  color: var(--color-ink-muted);
  background: var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  cursor: default;
}

.attached__expired {
  font-size: var(--text-sm);
  font-weight: 600;
}

.attached__error {
  max-width: 40ch;
  font-size: var(--text-xs);
  font-weight: 600;
}
</style>
