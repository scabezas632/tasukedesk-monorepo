<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { ComposerKind, EscalationAction } from '../../utils/escalations';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';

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
 */
const props = withDefaults(defineProps<{ modes: readonly ComposerKind[]; send: (action: EscalationAction) => Promise<boolean>; question?: string; busy?: boolean }>(), {
  question: undefined,
  busy: false,
});
const { t } = useI18n();
const name = useId();

const mode = ref<ComposerKind>(props.modes[0] ?? 'note');
/** The default follows the modes: a question that starts waiting makes the answer the default, a mode no longer offered falls back to it. */
watch(
  () => [...props.modes],
  (now, before) => {
    const first = now[0];
    if (first !== undefined && (first !== before[0] || !now.includes(mode.value))) mode.value = first;
  },
);
const text = ref('');
const sending = ref(false);
const key = computed(() => MODES[mode.value].key);
const ready = computed(() => text.value.trim() !== '' && !props.busy && !sending.value);
const answering = computed(() => mode.value === 'provide-information' && props.question !== undefined);
/** The help desk chose a note while a question waits for it: a note does not answer it, so the team stays paused. Said at the moment it matters, with the way back. */
const unanswered = computed(() => mode.value === 'note' && props.question !== undefined && props.modes.includes('provide-information'));

async function submit(): Promise<void> {
  if (!ready.value) return;
  sending.value = true;
  try {
    if (await props.send({ kind: mode.value, text: text.value.trim() })) text.value = '';
  } finally {
    sending.value = false;
  }
}
function onKey(event: KeyboardEvent): void {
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
        >
        <span>{{ t(`escalations.composer.modes.${MODES[option].key}`) }}</span>
      </label>
    </div>
    <blockquote
      v-if="answering"
      class="composer__question"
      data-part="composer-question"
    >
      <span class="composer__question-label">{{ t('escalations.composer.answering') }}</span>
      <span class="composer__question-text">{{ question }}</span>
    </blockquote>
    <UiInput
      v-model="text"
      class="composer__text"
      data-part="composer-text"
      :label="t(`escalations.composer.text.${key}`)"
      :hint="t(`escalations.composer.hint.${key}`)"
      :rows="3"
      multiline
      @keydown="onKey"
    />
    <p
      v-if="unanswered"
      class="composer__unanswered"
      role="status"
      data-part="composer-unanswered"
    >
      <span>{{ t('escalations.composer.unanswered.text') }}</span>
      <UiButton
        variant="quiet"
        @click="mode = 'provide-information'"
      >
        {{ t('escalations.composer.unanswered.action') }}
      </UiButton>
    </p>
    <div class="composer__foot">
      <span class="composer__shortcut">{{ t('escalations.composer.shortcut') }}</span>
      <UiButton
        type="submit"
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
.composer__unanswered {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-3);
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}

/* The question being answered, quoted short so it is unmistakable which one it is. */
.composer__question {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}

.composer__question-label {
  font-weight: 700;
}

.composer__question-text {
  display: -webkit-box;
  overflow: hidden;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  line-clamp: 2;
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
