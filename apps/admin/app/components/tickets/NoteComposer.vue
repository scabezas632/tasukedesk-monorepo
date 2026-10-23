<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import type { CannedResponseAttachment, RenderedCannedResponse } from '@tasuke/sdk';
import { useQuickReplyDraft } from '../../composables/useQuickReplyDraft';
import type { QuickReplyPickerHandle } from '../../composables/useQuickReplyDraft';
import QuickReplyPicker from '../quick-replies/QuickReplyPicker.vue';
import QuickReplySkipped from '../quick-replies/QuickReplySkipped.vue';
import UiButton from '../ui/UiButton.vue';
import AttachmentPicker from './AttachmentPicker.vue';

/**
 * Where an internal note is written. It says, next to the field, that the note does not reach the customer. The parent empties it with `clear()` once the note was added, and puts the
 * focus in its field with `focus()` when it opens it.
 */
const props = defineProps<{ busy: boolean; ticketId: string }>();
/** The text and the files that go with it (ADR-0049: as internal as the note; with a file, the text may be empty). */
const emit = defineEmits<{ submit: [body: string, attachmentIds: string[]] }>();
const { t } = useI18n();

const id = useId();
const body = ref('');
const field = useTemplateRef<HTMLTextAreaElement>('field');
const picker = useTemplateRef<{ clear: () => void; seed: (copies: readonly CannedResponseAttachment[]) => void }>('picker');
const quickReplies = useTemplateRef<QuickReplyPickerHandle>('quickReplies');
const files = ref<{ ids: string[]; uploading: boolean }>({ ids: [], uploading: false });
/** The quick replies of an internal note (ADR-0080 §3): those for any composer and the INTERNAL_ONLY ones, with their files (§7). */
const quickTarget = computed(() => ({ composer: 'INTERNAL_NOTE' as const, ticketId: props.ticketId }));
const quickListId = `${id}-quick-replies`;
const { mode: quickMode, query: quickQuery, skipped, highlighted, track, toggle, close, onKey: quickKey, insert, reset } = useQuickReplyDraft(body, field, quickReplies);
function onInsert(rendered: RenderedCannedResponse): void {
  insert(rendered);
  picker.value?.seed(rendered.attachments);
}
/** Nothing to send: no text and no file, or a file still on its way. */
const blank = computed(() => (body.value.trim() === '' && files.value.ids.length === 0) || files.value.uploading);

/**
 * Set from the moment a note is sent until the attempt is over or the text changes: the text stays on screen while the note is on its way, and the parent only says it is busy a render
 * later, so two Ctrl+Enter in a row would otherwise add the note twice.
 */
const sent = ref(false);
watch(() => props.busy, (busy) => {
  if (!busy) sent.value = false; // the attempt is over; if it worked the parent has emptied the field, if it failed the text is still there to send again
});
watch([body, files], () => (sent.value = false));

function send(): void {
  if (blank.value || props.busy || sent.value) return;
  sent.value = true;
  emit('submit', body.value.trim(), [...files.value.ids]);
}

function onKey(event: KeyboardEvent): void {
  if (quickKey(event)) return;
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    send();
  }
}

defineExpose({
  clear: (): void => {
    body.value = '';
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
    <div class="composer__head">
      <label
        class="composer__label"
        :for="id"
      >{{ t('tickets.note.heading') }}</label>
    </div>
    <textarea
      :id="id"
      ref="field"
      v-model="body"
      class="composer__field"
      rows="3"
      maxlength="20000"
      :aria-describedby="`${id}-hint`"
      aria-autocomplete="list"
      :aria-controls="quickMode === 'shortcut' ? quickListId : undefined"
      :aria-activedescendant="quickMode === 'shortcut' ? highlighted : undefined"
      @keydown="onKey"
      @input="track"
      @click="track"
      @keyup="track"
    />
    <div class="composer__tools">
      <UiButton
        variant="quiet"
        data-part="open-quick-replies"
        :aria-expanded="quickMode === 'menu' ? 'true' : 'false'"
        :disabled="busy"
        @click="toggle"
      >
        {{ t('tickets.quickReplies.open') }}
      </UiButton>
      <span class="composer__hint">{{ t('tickets.quickReplies.openHint') }}</span>
    </div>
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
    <AttachmentPicker
      ref="picker"
      :ticket-id="ticketId"
      :disabled="busy"
      @change="files = $event"
    />
    <div class="composer__foot">
      <p
        :id="`${id}-hint`"
        class="composer__hint"
      >
        {{ t('tickets.composer.hint') }}
      </p>
      <UiButton
        type="submit"
        data-part="submit"
        :busy="busy"
        :disabled="blank"
      >
        {{ t('tickets.composer.submit') }}
      </UiButton>
    </div>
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

.composer__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
}

.composer__label {
  font-size: var(--text-sm);
  font-weight: 700;
}

.composer__field {
  width: 100%;
  padding: var(--space-2) var(--space-3);
  resize: vertical;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.composer__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.composer__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.composer__hint {
  font-size: var(--text-xs);
  color: var(--note-text);
}
</style>
