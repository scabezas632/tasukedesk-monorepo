<script setup lang="ts">
import type { Attachment } from '@tasuke/sdk';
import { onBeforeUnmount, reactive, ref, useId, watch } from 'vue';
import { attachmentUrl, downloadAttachment, fetchAttachmentBlob, formatBytes, isDownloadable, isExpired, isPlayable, isPreviewable } from '../../utils/attachments';
import { formatDate } from '../../utils/format';
import { problemMessageKey } from '../../utils/problem';
import UnscannableDownloadDialog from './UnscannableDownloadDialog.vue';
import UnscannableNotice from './UnscannableNotice.vue';

/**
 * The files of a message (ADR-0049): each one downloads through the BFF with the agent's session, never from the API or the store; a raster image shows a small
 * preview through the same route. A file nobody scanned says so; one the scanner could not look into carries a warning beside its name (ADR-0193 §4), no preview,
 * and a question before its download (ADR-0195 §1), so it is a button: a link could be opened in another tab, past the question;
 * one it holds back is shown blocked, with no link. An expired one (ADR-0072 §8) keeps its
 * place as «Adjunto expirado», with its type and size, no name and nothing to open. A file whose retention runs out between the read and the click answers 410
 * ATTACHMENT_EXPIRED: the download says why, under the file, instead of saving a broken one. A webm or mp4 video (ADR-0123 §5) is fetched whole through the same route
 * only when the agent asks to play it, retyped as the video it is, and played from an object URL with controls and no autoplay; the URL is revoked when the file
 * leaves the list or the list goes away. A clip that cannot load says so and keeps its download link.
 */
const props = withDefaults(
  defineProps<{
    ticketId: string;
    attachments: readonly Attachment[];
    /** Where a file is served from, when it is not a file of `ticketId`'s own messages (ADR-0110 §5: the conversation of an internal request). */
    urlOf?: (attachmentId: string, inline: boolean) => string;
    /** The name of the list for assistive technology, when it is not the files of a message (ADR-0143 §4: the files of a field). */
    label?: string;
    /** ADR-0143 §4: the label of the `FILE` field a file is in, `undefined` for one the catalog does not know: the file is then shown without a tag. */
    fieldLabelOf?: (fieldId: string) => string | undefined;
  }>(),
  { urlOf: undefined, label: undefined, fieldLabelOf: undefined },
);
const fileUrl = (attachmentId: string, inline = false): string => props.urlOf?.(attachmentId, inline) ?? attachmentUrl(props.ticketId, attachmentId, inline);
const { t, te, locale } = useI18n();
const id = useId();
const isUnscannable = (attachment: Attachment): boolean => attachment.scanStatus === 'UNSCANNABLE';
const noticeId = (attachment: Attachment): string => `${id}-unscannable-${attachment.id}`;
/** The label of the field a file is in, for its tag. */
const fieldOf = (attachment: Attachment): string | undefined => (attachment.customFieldId === undefined ? undefined : props.fieldLabelOf?.(attachment.customFieldId));

/** The words of a failed download, per file; a preview that cannot load is dropped instead of showing a broken image. */
const failures = reactive(new Map<string, string>());
const brokenPreviews = reactive(new Set<string>());

/** The object URL of each video being played, the ones being fetched and the ones that could not load. */
const videos = reactive(new Map<string, string>());
const loadingVideos = reactive(new Set<string>());
const brokenVideos = reactive(new Set<string>());
let disposed = false;

async function play(attachment: Attachment): Promise<void> {
  brokenVideos.delete(attachment.id);
  loadingVideos.add(attachment.id);
  const fetched = await fetchAttachmentBlob(fileUrl(attachment.id), attachment.contentType);
  loadingVideos.delete(attachment.id);
  if (!fetched.ok) {
    brokenVideos.add(attachment.id);
    return;
  }
  const url = URL.createObjectURL(fetched.blob);
  if (disposed || !props.attachments.some((listed) => listed.id === attachment.id)) URL.revokeObjectURL(url);
  else videos.set(attachment.id, url);
}

watch(
  () => props.attachments.map((attachment) => attachment.id),
  (ids) => {
    for (const [id, url] of videos) {
      if (ids.includes(id)) continue;
      URL.revokeObjectURL(url);
      videos.delete(id);
    }
  },
);

onBeforeUnmount(() => {
  disposed = true;
  for (const url of videos.values()) URL.revokeObjectURL(url);
  videos.clear();
});

/** The file whose download waits for the agent's answer. */
const asking = ref<string>();
function confirmed(attachment: Attachment): void {
  asking.value = undefined;
  void download(attachment);
}

async function download(attachment: Attachment): Promise<void> {
  failures.delete(attachment.id);
  const outcome = await downloadAttachment(fileUrl(attachment.id), attachment.filename ?? attachment.id);
  if (!outcome.ok) failures.set(attachment.id, t(problemMessageKey(outcome.code, (key) => te(key))));
}
</script>

<template>
  <ul
    v-if="attachments.length > 0"
    class="attached"
    :aria-label="label ?? t('tickets.attachments.ofMessage')"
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
        <span
          v-if="fieldOf(attachment)"
          class="attached__field"
          :title="t('tickets.attachments.inField', { field: fieldOf(attachment) })"
          data-part="attachment-field"
        >{{ fieldOf(attachment) }}</span>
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
          :src="fileUrl(attachment.id, true)"
          :alt="t('tickets.attachments.preview', { name: attachment.filename })"
          loading="lazy"
          data-part="attachment-thumbnail"
          @error="brokenPreviews.add(attachment.id)"
        >
        <template v-if="isPlayable(attachment)">
          <video
            v-if="videos.has(attachment.id)"
            class="attached__video"
            :src="videos.get(attachment.id)"
            controls
            preload="metadata"
            :aria-label="attachment.filename ?? undefined"
            data-part="attachment-video"
          />
          <button
            v-else
            type="button"
            class="attached__play"
            :aria-label="t('tickets.attachments.playNamed', { name: attachment.filename })"
            :disabled="loadingVideos.has(attachment.id)"
            :aria-busy="loadingVideos.has(attachment.id)"
            data-part="attachment-play"
            @click="play(attachment)"
          >{{ loadingVideos.has(attachment.id) ? t('tickets.attachments.videoLoading') : t('tickets.attachments.play') }}</button>
          <span
            v-if="brokenVideos.has(attachment.id)"
            class="attached__error"
            role="alert"
            data-part="attachment-error"
          >{{ t('tickets.attachments.videoFailed') }}</span>
        </template>
        <button
          v-if="isUnscannable(attachment)"
          type="button"
          class="attached__link attached__link--ask"
          aria-haspopup="dialog"
          :aria-describedby="noticeId(attachment)"
          data-part="attachment-download"
          @click="asking = attachment.id"
        >{{ attachment.filename }}</button>
        <a
          v-else-if="isDownloadable(attachment)"
          class="attached__link"
          :href="fileUrl(attachment.id)"
          :download="attachment.filename"
          data-part="attachment-download"
          @click.prevent="download(attachment)"
        >{{ attachment.filename }}</a>
        <span
          v-else
          class="attached__blocked"
          data-part="attachment-blocked"
        >{{ attachment.filename }} · {{ t(`tickets.attachments.scan.${attachment.scanStatus}`) }}</span>
        <UnscannableNotice
          v-if="isUnscannable(attachment)"
          :id="noticeId(attachment)"
          class="attached__notice"
        />
        <UnscannableDownloadDialog
          v-if="isUnscannable(attachment)"
          :open="asking === attachment.id"
          :name="attachment.filename ?? ''"
          @close="asking = undefined"
          @download="confirmed(attachment)"
        />
        <span class="attached__meta">{{ formatBytes(attachment.size, locale) }}<template v-if="attachment.scanStatus === 'NOT_SCANNED' && !attachment.derived"> · {{ t('tickets.attachments.notScanned') }}</template></span>
        <span
          v-if="attachment.derived"
          class="attached__meta"
          data-part="attachment-derived"
        >{{ t('tickets.attachments.derived') }}</span>
        <span
          v-if="fieldOf(attachment)"
          class="attached__field"
          :title="t('tickets.attachments.inField', { field: fieldOf(attachment) })"
          data-part="attachment-field"
        >{{ fieldOf(attachment) }}</span>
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
  align-content: start;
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

.attached__video {
  display: block;
  width: 320px;
  max-width: 100%;
  max-height: 240px;
  background: var(--color-ink);
  border-radius: var(--radius-sm);
}

.attached__play {
  justify-self: start;
  font-size: var(--text-sm);
}

.attached__link,
.attached__blocked {
  overflow-wrap: anywhere;
  font-size: var(--text-sm);
}

/* A button that reads as the links beside it. */
.attached__link--ask {
  justify-self: start;
  padding: 0;
  font-family: inherit;
  color: var(--color-action-text);
  text-align: start;
  text-decoration: underline;
  text-underline-offset: 0.2em;
  background: none;
  border: 0;
  cursor: pointer;
}

.attached__notice {
  max-inline-size: 40ch;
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

.attached__field {
  justify-self: start;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 600;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.attached__error {
  max-width: 40ch;
  font-size: var(--text-xs);
  font-weight: 600;
}
</style>
