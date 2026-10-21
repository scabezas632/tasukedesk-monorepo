<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Team } from '@tasuke/sdk';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * «Derivar» (ADR-0055 §1): the help desk chooses the target team (level 2 or more of the ticket's product), writes the reason and the summary the team needs. The summary is required;
 * nothing of it reaches the customer. It only asks: the parent sends the request, and when the API refuses its code is said here, with what was typed kept.
 */
/** `relatedCount`: the related tickets of the ticket (ADR-0076 §2), linked to the escalation too when they take it; the dialog says so before the help desk escalates. */
const props = withDefaults(defineProps<{ open: boolean; teams: readonly Team[]; busy?: boolean; error?: string; relatedCount?: number }>(), { busy: false, error: undefined, relatedCount: 0 });
const emit = defineEmits<{ submit: [request: { teamId: string; reason: string; summary: string }]; close: [] }>();
const { t } = useI18n();

const teamId = ref('');
const reason = ref('');
const summary = ref('');
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    teamId.value = props.teams.length === 1 ? (props.teams[0]?.id ?? '') : '';
    reason.value = '';
    summary.value = '';
  },
  { immediate: true },
);

const options = computed(() => props.teams.map((team) => ({ value: team.id, label: `${team.name} · ${t('escalations.card.level', { level: team.level })}` })));
const complete = computed(() => teamId.value !== '' && reason.value.trim() !== '' && summary.value.trim() !== '');

function submit(): void {
  if (!complete.value) return;
  emit('submit', { teamId: teamId.value, reason: reason.value.trim(), summary: summary.value.trim() });
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('escalations.dialog.escalate.title')"
    :submit-label="t('escalations.dialog.escalate.submit')"
    :busy="busy"
    :disabled="!complete"
    :error="error"
    @submit="submit"
    @close="emit('close')"
  >
    <p
      v-if="teams.length === 0"
      data-part="no-teams"
    >
      {{ t('escalations.dialog.escalate.noTeams') }}
    </p>
    <UiSelect
      v-else
      id="escalate-team"
      v-model="teamId"
      :label="t('escalations.dialog.escalate.team')"
      :options="options"
      :placeholder="t('escalations.dialog.escalate.choose')"
    />
    <UiInput
      v-model="reason"
      :label="t('escalations.dialog.escalate.reason')"
      required
    />
    <UiInput
      v-model="summary"
      :label="t('escalations.dialog.escalate.summary')"
      :hint="t('escalations.dialog.escalate.hint')"
      :rows="5"
      multiline
      required
    />
    <p
      v-if="relatedCount > 0"
      class="escalate__related"
      data-part="escalate-related"
    >
      {{ t('escalations.dialog.escalate.related', { count: relatedCount }, relatedCount) }}
    </p>
  </ConfigDialog>
</template>

<style scoped>
.escalate__related {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
</style>
