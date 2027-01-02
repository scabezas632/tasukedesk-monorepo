<script setup lang="ts">
import { ref, useId } from 'vue';
import type { CannedResponse, CannedResponseAttachment } from '@tasuke/sdk';
import type { QuickReplyActions } from '../../composables/useQuickReplies';
import { downloadAttachment, formatBytes } from '../../utils/attachments';
import { problemMessageKey } from '../../utils/problem';
import { bodyReasonKey } from '../../utils/rich-text';
import { fileRefusalOf, isPreviewableFile, MAX_QUICK_REPLY_FILES, quickReplyFileUrl } from '../../utils/quick-replies';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UnscannableDownloadDialog from '../tickets/UnscannableDownloadDialog.vue';
import UnscannableNotice from '../tickets/UnscannableNotice.vue';

/**
 * The own files of a saved quick reply (ADR-0080 §7): each with its size and what the scanner said (a pending or infected one is never inserted in a ticket), removed one
 * at a time, and one more added from the agent's device. One the scanner let through is downloaded through the BFF, and an image previewed. What the API would refuse (10 files, 10 MB each, 18 MB together) is said before uploading; the API still judges
 * the type, the size and the scanner, and its refusal is said here.
 */
const props = defineProps<{ reply: CannedResponse; actions: QuickReplyActions }>();
const { t, te, locale } = useI18n();
const id = useId();

const busy = ref(false);
const error = ref<string>();
/** The fixed reason of a refusal: a file the text still shows cannot be removed (ADR-0087 §6). */
const reason = ref<string>();
const errorKey = (code: string): string => bodyReasonKey(reason.value, 'config.quickReplies.reasons', (key) => te(key)) ?? problemMessageKey(code, (key) => te(key));
const input = ref<HTMLInputElement>();

const unscannable = (file: CannedResponseAttachment): boolean => file.scanStatus === 'UNSCANNABLE';
const blocked = (file: CannedResponseAttachment): boolean => file.scanStatus === 'PENDING' || file.scanStatus === 'INFECTED';

async function add(event: Event): Promise<void> {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  target.value = '';
  if (file === undefined || busy.value) return;
  reason.value = undefined;
  error.value = fileRefusalOf(file, props.reply.attachments);
  if (error.value !== undefined) return;
  busy.value = true;
  try {
    const outcome = await props.actions.upload(props.reply.id, file);
    if (!outcome.ok) error.value = outcome.code;
  } finally {
    busy.value = false;
  }
}

/** ADR-0195 §1: the file the antivirus could not look into whose download waits for the agent's answer. */
const asking = ref<string>();
const start = (file: CannedResponseAttachment): void => void (unscannable(file) ? (asking.value = file.id) : download(file));
function confirmed(file: CannedResponseAttachment): void {
  asking.value = undefined;
  void download(file);
}

/** The download through the BFF: fetched first and saved only when it arrived, so a refusal (a file held back meanwhile) is said in words. */
async function download(file: CannedResponseAttachment): Promise<void> {
  error.value = undefined;
  reason.value = undefined;
  const outcome = await downloadAttachment(quickReplyFileUrl(props.reply.id, file.id), file.fileName);
  if (!outcome.ok) error.value = outcome.code;
}

async function remove(file: CannedResponseAttachment): Promise<void> {
  if (busy.value) return;
  error.value = undefined;
  reason.value = undefined;
  busy.value = true;
  try {
    const outcome = await props.actions.removeFile(props.reply.id, file.id);
    if (!outcome.ok) {
      error.value = outcome.code;
      reason.value = outcome.reason;
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section
    class="qr-files"
    data-part="quick-reply-files"
    :aria-labelledby="`${id}-files`"
  >
    <h3
      :id="`${id}-files`"
      class="qr-files__title"
    >
      {{ t('config.quickReplies.files.title') }}
    </h3>
    <p class="qr-files__note">
      {{ t('config.quickReplies.files.hint', { max: MAX_QUICK_REPLY_FILES }) }}
    </p>
    <ul
      v-if="reply.attachments.length > 0"
      class="qr-files__list"
    >
      <li
        v-for="file in reply.attachments"
        :key="file.id"
        class="qr-files__item"
        data-part="quick-reply-file"
        :data-blocked="blocked(file) ? 'true' : undefined"
      >
        <span class="qr-files__name">{{ file.fileName }}</span>
        <span class="qr-files__meta">{{ formatBytes(file.size, locale) }}</span>
        <UnscannableNotice
          v-if="unscannable(file)"
          :id="`${id}-unscannable-${file.id}`"
          class="qr-files__notice"
        />
        <span
          v-else
          class="cfg-tag"
          :data-scan="file.scanStatus"
        >{{ t(`config.quickReplies.files.scan.${file.scanStatus}`) }}</span>
        <a
          v-if="isPreviewableFile(file)"
          class="qr-files__link"
          :href="quickReplyFileUrl(reply.id, file.id, true)"
          target="_blank"
          rel="noopener"
          :aria-label="t('config.quickReplies.files.previewOf', { name: file.fileName })"
          data-part="quick-reply-file-preview"
        >{{ t('config.quickReplies.files.preview') }}</a>
        <UiButton
          v-if="!blocked(file)"
          variant="quiet"
          :aria-label="t('config.quickReplies.files.downloadOf', { name: file.fileName })"
          :aria-describedby="unscannable(file) ? `${id}-unscannable-${file.id}` : undefined"
          :aria-haspopup="unscannable(file) ? 'dialog' : undefined"
          data-part="quick-reply-file-download"
          @click="start(file)"
        >
          {{ t('config.quickReplies.files.download') }}
        </UiButton>
        <UiButton
          variant="quiet"
          :busy="busy"
          :aria-label="t('config.quickReplies.files.removeOf', { name: file.fileName })"
          data-part="quick-reply-file-remove"
          @click="remove(file)"
        >
          {{ t('config.quickReplies.files.remove') }}
        </UiButton>
        <UnscannableDownloadDialog
          v-if="unscannable(file)"
          :open="asking === file.id"
          :name="file.fileName"
          @close="asking = undefined"
          @download="confirmed(file)"
        />
      </li>
    </ul>
    <p
      v-else
      class="qr-files__note"
    >
      {{ t('config.quickReplies.files.none') }}
    </p>
    <div class="qr-files__add">
      <label
        class="qr-files__label"
        :for="`${id}-input`"
      >{{ t('config.quickReplies.files.add') }}</label>
      <input
        :id="`${id}-input`"
        ref="input"
        type="file"
        data-part="quick-reply-file-input"
        :disabled="busy || undefined"
        @change="add"
      >
    </div>
    <UiNotice
      v-if="error"
      tone="error"
      data-part="quick-reply-files-error"
    >
      {{ t(errorKey(error)) }}
    </UiNotice>
  </section>
</template>

<style scoped>
.qr-files {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.qr-files__title {
  margin: 0;
  font-size: var(--text-base);
}

.qr-files__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.qr-files__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.qr-files__item {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

.qr-files__item .cfg-tag {
  margin-inline-start: 0;
}

.qr-files__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.qr-files__notice {
  flex: 1 1 100%;
}

.qr-files__meta {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.qr-files__link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 600;
  color: var(--color-ink);
}

.qr-files__add {
  display: grid;
  gap: var(--space-1);
  justify-items: start;
}

.qr-files__label {
  font-weight: 600;
}
</style>
