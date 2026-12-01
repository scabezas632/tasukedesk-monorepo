<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Team } from '@tasuke/sdk';
import type { AskedActionKind, EscalationAction } from '../../utils/escalations';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

const KEYS: Record<AskedActionKind, string> = {
  'request-information': 'requestInformation',
  'provide-information': 'provideInformation',
  resolve: 'resolve',
  return: 'return',
  redirect: 'redirect',
};

/**
 * One dialog for the moves on an escalation that need words: the question and the answer (when a card of the board is moved, ADR-0129 §5), the resolution note, the reason to return or redirect it (and the team to redirect it to). The text is required. It only
 * asks: the parent sends the request and says here why the API refused. A note, a question and an answer are written in the composer of the activity instead.
 */
const props = withDefaults(defineProps<{ kind: AskedActionKind | undefined; teams?: readonly Team[]; busy?: boolean; error?: string }>(), { teams: () => [], busy: false, error: undefined });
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

const key = computed(() => `escalations.dialog.${KEYS[props.kind ?? 'resolve']}`);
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
