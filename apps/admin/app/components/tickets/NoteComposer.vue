<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import type { CannedResponseAttachment, RenderedCannedResponse } from '@tasuke/sdk';
import { useRichQuickReplyDraft } from '../../composables/useRichQuickReplyDraft';
import type { RichTextHandle } from '../../composables/useRichQuickReplyDraft';
import type { QuickReplyPickerHandle } from '../../composables/useQuickReplyDraft';
import QuickReplyPicker from '../quick-replies/QuickReplyPicker.vue';
import QuickReplySkipped from '../quick-replies/QuickReplySkipped.vue';
import RichTextEditor from '../editor/RichTextEditor.vue';
import type { RichTextState, UploadedFile } from '../../utils/rich-text';
import UiButton from '../ui/UiButton.vue';
import { attachmentUrl } from '../../utils/attachments';
import { withKnownAttachments } from '../../utils/rich-text';
import AttachmentPicker from './AttachmentPicker.vue';

/**
 * Where an internal note is written. It says, next to the field, that the note does not reach the customer. The parent empties it with `clear()` once the note was added, and puts the
 * focus in its field with `focus()` when it opens it. The text is written in the visual editor (ADR-0087 §4) and sent as markdown of the subset; an image or a file in it is a
 * file of the note, as internal as the note.
 */
const props = defineProps<{ busy: boolean; ticketId: string }>();
/** The markdown and the files that go with it (ADR-0049: as internal as the note; with a file, the text may be empty). */
const emit = defineEmits<{ submit: [body: string, attachmentIds: string[]] }>();
const { t } = useI18n();

const id = useId();
const text = ref<RichTextState>({ markdown: '', length: 0, over: false, blank: true });
const field = useTemplateRef<RichTextHandle & { clear: () => void; removeAttachment: (attachmentId: string) => void }>('field');
const picker = useTemplateRef<{ choose: () => void; add: (files: readonly File[]) => void; full: boolean; drawable: (attachmentId: string) => boolean; clear: () => void; seed: (copies: readonly CannedResponseAttachment[]) => void; upload: (file: File) => Promise<UploadedFile | undefined> }>('picker');
const quickReplies = useTemplateRef<QuickReplyPickerHandle>('quickReplies');
const files = ref<{ ids: string[]; uploading: boolean }>({ ids: [], uploading: false });
/** The quick replies of an internal note (ADR-0080 §3): those for any composer and the INTERNAL_ONLY ones, with their files (§7). */
const quickTarget = computed(() => ({ composer: 'INTERNAL_NOTE' as const, ticketId: props.ticketId }));
const quickListId = `${id}-quick-replies`;
const { mode: quickMode, query: quickQuery, skipped, highlighted, track, toggle, close, onKey: quickKey, insert, reset } = useRichQuickReplyDraft(field, quickReplies);
function onInsert(rendered: RenderedCannedResponse): void {
  picker.value?.seed(rendered.attachments);
  insert(rendered);
}
const imageSource = (attachmentId: string): string | undefined => (picker.value?.drawable(attachmentId) === false ? undefined : attachmentUrl(props.ticketId, attachmentId, true));
const upload = (file: File): Promise<UploadedFile | undefined> => picker.value?.upload(file) ?? Promise.resolve(undefined);
const known = (attachmentId: string): boolean => files.value.ids.includes(attachmentId);
/** Nothing to send: no text and no file, a file still on its way, or a text over the limit of its markdown. */
const blank = computed(() => (text.value.blank && files.value.ids.length === 0) || files.value.uploading || text.value.over);

/**
 * Set from the moment a note is sent until the attempt is over or the text changes: the text stays on screen while the note is on its way, and the parent only says it is busy a render
 * later, so two Ctrl+Enter in a row would otherwise add the note twice.
 */
const sent = ref(false);
watch(() => props.busy, (busy) => {
  if (!busy) sent.value = false; // the attempt is over; if it worked the parent has emptied the field, if it failed the text is still there to send again
});
watch([() => text.value.markdown, files], () => (sent.value = false));

function send(): void {
  if (blank.value || props.busy || sent.value) return;
  sent.value = true;
  emit('submit', withKnownAttachments(text.value.markdown, new Set(files.value.ids)), [...files.value.ids]);
}

function onKey(event: KeyboardEvent): boolean {
  if (quickKey(event)) return true;
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    send();
    return true;
  }
  return false;
}

defineExpose({
  clear: (): void => {
    field.value?.clear();
    sent.value = false;
    picker.value?.clear();
    reset();
  },
  focus: (): void => field.value?.focus(),
});
</script>

<template>
  <form
    class="composer"
    data-part="note-composer"
    @submit.prevent="send"
  >
    <span
      class="composer__pin"
      aria-hidden="true"
    />
    <div
      class="composer__head"
      data-part="composer-head"
    >
      <span
        :id="`${id}-label`"
        class="composer__label"
        data-part="composer-label"
        @click="field?.focus()"
      >{{ t('tickets.note.heading') }}</span>
      <UiButton
        variant="quiet"
        data-part="open-quick-replies"
        :title="t('tickets.quickReplies.openHint')"
        :aria-expanded="quickMode === 'menu' ? 'true' : 'false'"
        :disabled="busy"
        @click="toggle"
      >
        {{ t('tickets.quickReplies.open') }} <span aria-hidden="true">{{ t('tickets.quickReplies.shortcut') }}</span>
      </UiButton>
    </div>
    <RichTextEditor
      ref="field"
      :labelledby="`${id}-label`"
      :describedby="`${id}-hint`"
      :image-source="imageSource"
      :upload="upload"
      :attach="() => picker?.choose()"
      :attach-dropped="(dropped: File[]) => picker?.add(dropped)"
      :attach-blocked="picker?.full ? t('errors.TOO_MANY_ATTACHMENTS') : undefined"
      :known-attachment="known"
      :keydown="onKey"
      :controls="quickMode === 'shortcut' ? quickListId : undefined"
      :active-descendant="quickMode === 'shortcut' ? highlighted : undefined"
      @change="text = $event"
      @caret="track"
    >
      <template #attachments>
        <AttachmentPicker
          ref="picker"
          :ticket-id="ticketId"
          :disabled="busy"
          @change="files = $event"
          @removed="field?.removeAttachment($event)"
        />
      </template>
      <template #send>
        <UiButton
          type="submit"
          data-part="submit"
          :busy="busy"
          :disabled="blank"
        >
          {{ t('tickets.composer.submit') }}
        </UiButton>
      </template>
    </RichTextEditor>
    <p
      :id="`${id}-hint`"
      class="composer__hint"
      data-part="composer-hint"
    >
      {{ t('tickets.composer.hint') }}
    </p>
    <QuickReplyPicker
      v-if="quickMode !== undefined"
      ref="quickReplies"
      :target="quickTarget"
      :query="quickQuery"
      :list-id="quickListId"
      @insert="onInsert"
      @close="close"
      @highlight="highlighted = $event"
    />
    <QuickReplySkipped
      :items="skipped"
      @dismiss="skipped = []"
    />
  </form>
</template>

<style scoped>
.composer {
  position: relative;
  display: grid;
  gap: var(--space-2);
  margin-block-start: var(--space-3); /* the pin sticks out above the card */
  padding: var(--space-4) var(--space-4) var(--space-3);
  background: var(--note-bg);
  color: var(--note-ink);
  border: 1px solid var(--note-line);
  border-radius: var(--radius-sm);
}

/* Written as it will be read: pinned by the same blank amber strip. */
.composer__pin {
  position: absolute;
  inset-block-start: -0.5rem;
  inset-inline-start: var(--space-4);
  width: 4.5rem;
  height: 1rem;
  background: var(--note-tape);
  transform: rotate(-2deg);
}

/* The label at the start, the quick replies at the end of the same line. */
.composer__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0 var(--space-3);
}

.composer__label {
  font-size: var(--text-sm);
  font-weight: 700;
}

.composer__hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--note-text);
}
</style>
