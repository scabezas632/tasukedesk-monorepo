<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Team } from '@tasuke/sdk';
import type { EscalationAction } from '../../utils/escalations';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/** The actions on an escalation that carry a text (ADR-0055): each asks for its text, and the redirect for the team too. */
export type TextActionKind = Exclude<EscalationAction['kind'], 'take'>;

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
 */
const props = withDefaults(defineProps<{ kind: TextActionKind | undefined; teams?: readonly Team[]; question?: string; busy?: boolean; error?: string }>(), { teams: () => [], question: undefined, busy: false, error: undefined });
const emit = defineEmits<{ submit: [action: EscalationAction]; close: [] }>();
const { t } = useI18n();

const text = ref('');
const teamId = ref('');
watch(
  () => props.kind,
  (kind) => {
    if (kind === undefined) return;
    text.value = '';
    teamId.value = '';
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
      v-model="text"
      :label="t(`${key}.label`)"
      :hint="t(`${key}.hint`)"
      :rows="4"
      multiline
      required
    />
  </ConfigDialog>
</template>

<style scoped>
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
