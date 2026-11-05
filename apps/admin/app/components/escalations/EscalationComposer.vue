<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import type { RenderedCannedResponse } from '@tasuke/sdk';
import { useQuickReplyDraft } from '../../composables/useQuickReplyDraft';
import type { QuickReplyPickerHandle } from '../../composables/useQuickReplyDraft';
import type { ComposerKind, EscalationAction } from '../../utils/escalations';
import QuickReplyPicker from '../quick-replies/QuickReplyPicker.vue';
import QuickReplySkipped from '../quick-replies/QuickReplySkipped.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/** The i18n segment and the `data-part` of each mode; the parts are the ones the toolbar buttons carried, now on the mode options. */
const MODES: Record<ComposerKind, { readonly key: string; readonly part: string }> = {
  note: { key: 'note', part: 'add-note' },
  'request-information': { key: 'requestInformation', part: 'request-information' },
  'provide-information': { key: 'provideInformation', part: 'provide-information' },
};

/**
 * The foot of an escalation's activity: where an agent writes in it (ADR-0055 §4, ADR-0056 §1). `modes` are what the agent may write, the default first (`composerModes`): a note, the
 * team's question for the help desk, the help desk's answer to `question`, the one waiting. The words of each send button are the ones of Slack. `send` performs the action and says
 * whether it went through: the text clears then, and stays when it was refused (the parent says why). Ctrl+Enter or Cmd+Enter sends.
 * A note of the escalation (`escalationId` given) offers the quick replies for escalation notes (ADR-0080 §9): their text only, since the note takes no files (§7). The question and
 * the answer offer none.
 */
/** `sendVariant`: the weight of the send button, where the screen holds its one `action` elsewhere (the ticket pane). */
const props = withDefaults(defineProps<{ modes: readonly ComposerKind[]; send: (action: EscalationAction) => Promise<boolean>; question?: string; busy?: boolean; escalationId?: string; sendVariant?: 'action' | 'secondary' }>(), {
  question: undefined,
  busy: false,
  escalationId: undefined,
  sendVariant: 'action',
});
const { t } = useI18n();
const name = useId();

const mode = ref<ComposerKind>(props.modes[0] ?? 'note');
const text = ref('');
/**
 * The default follows the modes: a question that starts waiting makes the answer the default, a mode no longer offered falls back to it. What is half written keeps its text and the kind
 * it shows while that kind is offered, so a note never turns into an answer by itself; one whose kind went away shows the new kind in its label and button before it can be sent. A draft kept while the default moved
 * under it goes to the new default once it is sent or cleared; a kind the agent chose, before the default moved with nothing written or at any time after, stays while they erase what they wrote.
 */
let defaultMoved = false;
watch(
  () => [...props.modes],
  (now, before) => {
    const first = now[0];
    if (first === undefined) return;
    if ((first !== before[0] && text.value.trim() === '') || !now.includes(mode.value)) mode.value = first;
    else if (first !== before[0]) defaultMoved = true;
  },
);
const onChosen = (): void => {
  defaultMoved = false;
};
watch(text, (now) => {
  if (!defaultMoved || now.trim() !== '') return;
  defaultMoved = false;
  mode.value = props.modes[0] ?? mode.value;
});
const sending = ref(false);
const key = computed(() => MODES[mode.value].key);
const ready = computed(() => text.value.trim() !== '' && !props.busy && !sending.value);
const input = useTemplateRef<{ control: HTMLInputElement | HTMLTextAreaElement | null }>('input');
const field = computed(() => (input.value?.control ?? null) as HTMLTextAreaElement | null);
const sendButton = useTemplateRef<{ $el: HTMLElement }>('sendButton');
const quickReplies = useTemplateRef<QuickReplyPickerHandle>('quickReplies');
const quickListId = `${name}-quick-replies`;
const quickTarget = computed(() => (mode.value === 'note' && props.escalationId !== undefined ? { composer: 'ESCALATION_NOTE' as const, escalationId: props.escalationId } : undefined));
const { mode: quickMode, query: quickQuery, skipped, highlighted, track, toggle, close, onKey: quickKey, insert, reset } = useQuickReplyDraft(text, field, quickReplies);
const onInsert = (rendered: RenderedCannedResponse): void => insert(rendered);
const quickAttrs = computed(() =>
  quickTarget.value === undefined
    ? {}
    : { 'aria-autocomplete': 'list', 'aria-controls': quickMode.value === 'shortcut' ? quickListId : undefined, 'aria-activedescendant': quickMode.value === 'shortcut' ? highlighted.value : undefined },
);
/** Leaving the note (or the escalation id going away) closes the picker and forgets what it said. */
watch(quickTarget, (target) => {
  if (target === undefined) reset();
});
function onTrack(): void {
  if (quickTarget.value !== undefined) track();
}

/** The help desk chose a note while a question waits for it: a note does not answer it, so the team stays paused. Said at the moment it matters, with the way back. */
const unanswered = computed(() => mode.value === 'note' && props.modes.includes('provide-information')); // the answer is offered only while a question waits, shown or not

async function submit(): Promise<void> {
  if (!ready.value) return;
  sending.value = true;
  try {
    if (await props.send({ kind: mode.value, text: text.value.trim() })) {
      text.value = '';
      reset();
      // The send button is off with the field empty, and a button that turns off drops the focus: it comes back here, unless the agent has moved on.
      const active = document.activeElement;
      if (active === null || active === document.body || active === sendButton.value?.$el) field.value?.focus();
    }
  } catch {
    // A send that failed outright is one that did not go through: the text stays to try again.
  } finally {
    sending.value = false;
  }
}
/** The picker's keys (arrows, Enter, Escape) come first while a typed shortcut has it open. */
function onKey(event: KeyboardEvent): void {
  if (quickTarget.value !== undefined && quickKey(event)) return;
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
  event.preventDefault();
  void submit();
}
</script>

<template>
  <form
    class="composer"
    data-part="composer"
    :aria-label="t('escalations.composer.label')"
    :data-mode="mode"
    @submit.prevent="submit"
  >
    <div
      v-if="modes.length > 1"
      class="composer__modes"
      role="radiogroup"
      :aria-label="t('escalations.composer.mode')"
    >
      <label
        v-for="option in modes"
        :key="option"
        class="composer__mode"
      >
        <input
          v-model="mode"
          class="composer__radio"
          type="radio"
          :name="name"
          :value="option"
          :data-part="MODES[option].part"
          @change="onChosen"
        >
        <span>{{ t(`escalations.composer.modes.${MODES[option].key}`) }}</span>
      </label>
    </div>
    <UiInput
      ref="input"
      v-model="text"
      class="composer__text"
      data-part="composer-text"
      :label="t(`escalations.composer.text.${key}`)"
      :hint="t(`escalations.composer.hint.${key}`)"
      :rows="3"
      :control-attrs="quickAttrs"
      multiline
      @keydown="onKey"
      @input="onTrack"
      @click="onTrack"
      @keyup="onTrack"
    />
    <template v-if="quickTarget !== undefined">
      <div class="composer__quick">
        <UiButton
          variant="quiet"
          data-part="open-quick-replies"
          :aria-expanded="quickMode === 'menu' ? 'true' : 'false'"
          :disabled="busy || sending"
          @click="toggle"
        >
          {{ t('tickets.quickReplies.open') }}
        </UiButton>
        <span class="composer__quick-hint">{{ t('tickets.quickReplies.openHint') }}</span>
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
    </template>
    <UiNotice
      v-if="unanswered"
      tone="warning"
      data-part="composer-unanswered"
    >
      {{ t('escalations.composer.unanswered.text') }}
      <template #actions>
        <UiButton
          variant="quiet"
          @click="mode = 'provide-information'"
        >
          {{ t('escalations.composer.unanswered.action') }}
        </UiButton>
      </template>
    </UiNotice>
    <div class="composer__foot">
      <span class="composer__shortcut">{{ t('escalations.composer.shortcut') }}</span>
      <UiButton
        ref="sendButton"
        type="submit"
        :variant="sendVariant"
        data-part="composer-send"
        :busy="busy || sending"
        :disabled="text.trim() === ''"
      >
        {{ t(`escalations.actions.${key}`) }}
      </UiButton>
    </div>
  </form>
</template>

<style scoped>
.composer {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-line);
}

/* The mode: a segmented choice like the ticket's activity switch, made of real radios so the keyboard works as it always does. */
.composer__modes {
  display: inline-flex;
  flex-wrap: wrap;
  justify-self: start;
  max-inline-size: 100%;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.composer__mode {
  position: relative;
  display: inline-flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  min-block-size: var(--tap);
  padding-inline: var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
  background: var(--color-surface);
  cursor: pointer;
}

.composer__mode + .composer__mode {
  border-inline-start: 1px solid var(--color-line-strong);
}

/* The radio covers its segment, invisible: a click lands on it, and the segment shows its state. */
.composer__radio {
  position: absolute;
  inset: 0;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.composer__mode:has(.composer__radio:checked) {
  color: var(--color-ink);
  background: var(--color-selected);
}

.composer__mode:has(.composer__radio:focus-visible) {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

/* A note while a question waits: the warning ground and words, never color alone, with the switch back to the answer. */
.composer__quick {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.composer__quick-hint {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.composer__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2) var(--space-3);
}

.composer__shortcut {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
