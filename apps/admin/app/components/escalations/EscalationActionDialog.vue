<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import type { RenderedCannedResponse, Team } from '@tasuke/sdk';
import { useQuickReplyDraft } from '../../composables/useQuickReplyDraft';
import type { QuickReplyPickerHandle } from '../../composables/useQuickReplyDraft';
import type { EscalationAction, TextActionKind } from '../../utils/escalations';
import ConfigDialog from '../config/ConfigDialog.vue';
import QuickReplyPicker from '../quick-replies/QuickReplyPicker.vue';
import QuickReplySkipped from '../quick-replies/QuickReplySkipped.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

const KEYS: Record<TextActionKind, string> = {
  'request-information': 'requestInformation',
  'provide-information': 'provideInformation',
  resolve: 'resolve',
  return: 'return',
  redirect: 'redirect',
  note: 'note',
};

/**
 * One dialog for the actions on an escalation that need words: the question for the help desk, the help desk's answer (with the question it answers in sight), the resolution note,
 * the reason to return or redirect it (and the team to redirect it to), and a note. The text is required. It only asks: the parent sends the request and says here why the API refused.
 * A note of the escalation (`escalationId` given) offers the quick replies for escalation notes (ADR-0078 §9): their text only, since the note takes no files (§7).
 */
const props = withDefaults(defineProps<{ kind: TextActionKind | undefined; teams?: readonly Team[]; question?: string; busy?: boolean; error?: string; escalationId?: string }>(), {
  teams: () => [],
  question: undefined,
  busy: false,
  error: undefined,
  escalationId: undefined,
});
const emit = defineEmits<{ submit: [action: EscalationAction]; close: [] }>();
const { t } = useI18n();

const text = ref('');
const teamId = ref('');

const input = useTemplateRef<{ control: HTMLInputElement | HTMLTextAreaElement | null }>('input');
const field = computed(() => (input.value?.control ?? null) as HTMLTextAreaElement | null);
const quickReplies = useTemplateRef<QuickReplyPickerHandle>('quickReplies');
const quickListId = `${useId()}-quick-replies`;
const quickTarget = computed(() => (props.kind === 'note' && props.escalationId !== undefined ? { composer: 'ESCALATION_NOTE' as const, escalationId: props.escalationId } : undefined));
const { mode: quickMode, query: quickQuery, skipped, highlighted, track, toggle, close, onKey, insert, reset } = useQuickReplyDraft(text, field, quickReplies);
const onInsert = (rendered: RenderedCannedResponse): void => insert(rendered);
const quickAttrs = computed(() =>
  quickTarget.value === undefined
    ? {}
    : { 'aria-autocomplete': 'list', 'aria-controls': quickMode.value === 'shortcut' ? quickListId : undefined, 'aria-activedescendant': quickMode.value === 'shortcut' ? highlighted.value : undefined },
);
function onFieldKey(event: KeyboardEvent): void {
  if (quickTarget.value !== undefined) onKey(event);
}
function onFieldTrack(): void {
  if (quickTarget.value !== undefined) track();
}

watch(
  () => props.kind,
  (kind) => {
    if (kind === undefined) return;
    text.value = '';
    teamId.value = '';
    reset();
  },
  { immediate: true },
);

const key = computed(() => `escalations.dialog.${KEYS[props.kind ?? 'note']}`);
const options = computed(() => props.teams.map((team) => ({ value: team.id, label: `${team.name} · ${t('escalations.card.level', { level: team.level })}` })));
const complete = computed(() => text.value.trim() !== '' && (props.kind !== 'redirect' || teamId.value !== ''));

function submit(): void {
  const kind = props.kind;
  if (kind === undefined || !complete.value) return;
  emit('submit', kind === 'redirect' ? { kind, text: text.value.trim(), teamId: teamId.value } : { kind, text: text.value.trim() });
}
</script>

<template>
  <ConfigDialog
    :open="kind !== undefined"
    :title="t(`${key}.title`)"
    :submit-label="t(`${key}.submit`)"
    :busy="busy"
    :disabled="!complete"
    :error="error"
    @submit="submit"
    @close="emit('close')"
  >
    <blockquote
      v-if="kind === 'provide-information' && question"
      class="escalation-question"
      data-part="question"
    >
      <p class="escalation-question__label">
        {{ t('escalations.dialog.provideInformation.question') }}
      </p>
      <p class="escalation-question__text">
        {{ question }}
      </p>
    </blockquote>
    <template v-if="kind === 'redirect'">
      <p
        v-if="teams.length === 0"
        data-part="no-teams"
      >
        {{ t('escalations.dialog.redirect.noTeams') }}
      </p>
      <UiSelect
        v-else
        id="redirect-team"
        v-model="teamId"
        :label="t('escalations.dialog.redirect.team')"
        :options="options"
        :placeholder="t('escalations.dialog.redirect.choose')"
      />
    </template>
    <UiInput
      ref="input"
      v-model="text"
      :label="t(`${key}.label`)"
      :hint="t(`${key}.hint`)"
      :rows="4"
      :control-attrs="quickAttrs"
      multiline
      required
      @keydown="onFieldKey"
      @input="onFieldTrack"
      @click="onFieldTrack"
      @keyup="onFieldTrack"
    />
    <template v-if="quickTarget !== undefined">
      <div class="escalation-quick">
        <UiButton
          variant="quiet"
          data-part="open-quick-replies"
          :aria-expanded="quickMode === 'menu' ? 'true' : 'false'"
          :disabled="busy"
          @click="toggle"
        >
          {{ t('tickets.quickReplies.open') }}
        </UiButton>
        <span class="escalation-quick__hint">{{ t('tickets.quickReplies.openHint') }}</span>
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
  </ConfigDialog>
</template>

<style scoped>
.escalation-quick {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.escalation-quick__hint {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.escalation-question {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-sunken);
  border-inline-start: 3px solid var(--color-line-strong);
}

.escalation-question__label {
  font-size: var(--text-sm);
  font-weight: 600;
}

.escalation-question__text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
