<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Status, Team } from '@tasuke/sdk';
import { ROLES, NO_OPEN_ESCALATIONS, edgeOf } from '../../utils/workflow-editor';
import type { Edge, Role } from '../../utils/workflow-editor';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The form of one step of the workflow: where it leads, who can take it (minimum role, only the assignee, members of some teams) and what must hold (no open escalations). Adding chooses the
 * target among the active statuses the origin has no step to yet; editing keeps the target. A step that leads to a SOLVED status needs the validator (golden rule 6): the box is checked and
 * disabled, with the reason, and the step is always built with it (even one loaded without it). The form only builds the step; the draft still flags a loaded graph the API would refuse.
 */
const props = defineProps<{
  open: boolean;
  from: Status | undefined;
  /** The step being edited, or `undefined` when a new one is added. */
  edge: Edge | undefined;
  /** The statuses a new step can lead to. */
  targets: readonly Status[];
  statuses: readonly Status[];
  teams: readonly Team[];
}>();
const emit = defineEmits<{ save: [edge: Edge]; close: [] }>();
const { t } = useI18n();

const target = ref('');
const role = ref('');
const assigneeOnly = ref(false);
const teamIds = ref<string[]>([]);
const validator = ref(false);
const targetError = ref<string>();

const targetStatus = computed(() => props.statuses.find((status) => status.id === (props.edge?.toStatusId ?? target.value)));
const required = computed(() => targetStatus.value?.category === 'SOLVED');
const categoryOf = (status: Status): string => t(`tickets.category.${status.category}`);
const nameOf = (id: string): string => props.statuses.find((status) => status.id === id)?.name ?? '—';
const sortedTeams = computed(() => [...props.teams].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)));
const targetOptions = computed(() => props.targets.map((status) => ({ value: status.id, label: `${status.name} (${categoryOf(status)})` })));
const roleOptions = computed(() => ROLES.map((value) => ({ value, label: t(`config.roles.${value}`) })));

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    target.value = '';
    targetError.value = undefined;
    role.value = props.edge?.minimumRole ?? '';
    assigneeOnly.value = props.edge?.assigneeOnly ?? false;
    teamIds.value = [...(props.edge?.teamIds ?? [])];
    validator.value = props.edge?.validators.includes(NO_OPEN_ESCALATIONS) ?? false;
  },
  { immediate: true },
);

// A way into a SOLVED status always carries the validator; the user's own choice comes back when the target stops being one.
const validatorChecked = computed(() => required.value || validator.value);

const teamChecked = (id: string): boolean => teamIds.value.includes(id);
function toggleTeam(id: string, checked: boolean): void {
  teamIds.value = checked ? [...teamIds.value, id] : teamIds.value.filter((existing) => existing !== id);
}

function submit(): void {
  const from = props.from;
  const toStatusId = props.edge?.toStatusId ?? target.value;
  if (from === undefined) return;
  if (toStatusId === '') return void (targetError.value = t('config.workflow.step.targetRequired'));
  emit(
    'save',
    edgeOf({
      fromStatusId: from.id,
      toStatusId,
      minimumRole: role.value === '' ? null : (role.value as Role),
      assigneeOnly: assigneeOnly.value,
      teamIds: teamIds.value,
      validators: validatorChecked.value ? [NO_OPEN_ESCALATIONS] : [],
    }),
  );
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="edge ? t('config.workflow.step.editTitle', { from: from?.name ?? '—', to: nameOf(edge.toStatusId) }) : t('config.workflow.step.addTitle', { status: from?.name ?? '—' })"
    :submit-label="edge ? t('config.workflow.step.submitEdit') : t('config.workflow.step.submitAdd')"
    :disabled="!edge && targets.length === 0"
    @submit="submit"
    @close="emit('close')"
  >
    <template v-if="!edge">
      <p
        v-if="targets.length === 0"
        class="cfg-muted"
        data-part="no-targets"
      >
        {{ t('config.workflow.step.targetNone') }}
      </p>
      <UiSelect
        v-else
        v-model="target"
        data-part="target"
        :label="t('config.workflow.step.target')"
        :placeholder="t('config.workflow.step.targetChoose')"
        :options="targetOptions"
      />
      <p
        v-if="targetError"
        class="step__error"
        role="alert"
        data-part="target-error"
      >
        {{ targetError }}
      </p>
    </template>
    <UiSelect
      v-model="role"
      data-part="role"
      :label="t('config.workflow.step.role')"
      :placeholder="t('config.workflow.step.roleAny')"
      :options="roleOptions"
    />
    <UiCheckbox
      v-model="assigneeOnly"
      data-part="assignee-only"
      :label="t('config.workflow.step.assigneeOnly')"
    />
    <fieldset class="step__teams">
      <legend>{{ t('config.workflow.step.teams') }}</legend>
      <p
        v-if="sortedTeams.length === 0"
        class="cfg-muted"
      >
        {{ t('config.workflow.step.teamsNone') }}
      </p>
      <template v-else>
        <UiCheckbox
          v-for="team in sortedTeams"
          :key="team.id"
          :model-value="teamChecked(team.id)"
          :data-team="team.id"
          :label="t('config.workflow.step.team', { name: team.name, level: team.level })"
          @update:model-value="(checked) => toggleTeam(team.id, checked)"
        />
        <p class="cfg-muted">
          {{ t('config.workflow.step.teamsHint') }}
        </p>
      </template>
    </fieldset>
    <div class="step__validator">
      <UiCheckbox
        :model-value="validatorChecked"
        :disabled="required"
        data-part="validator"
        :label="t('config.workflow.step.validator')"
        @update:model-value="(checked) => (validator = checked)"
      />
      <p
        class="cfg-muted"
        data-part="validator-note"
      >
        {{ required ? t('config.workflow.step.validatorRequired') : t('config.workflow.step.validatorHint') }}
      </p>
    </div>
  </ConfigDialog>
</template>

<style scoped>
.step__teams {
  display: grid;
  gap: 0;
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.step__teams legend {
  padding: 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

.step__validator {
  display: grid;
  gap: var(--space-1);
}

.step__error {
  padding: var(--space-2) var(--space-3);
  background: var(--blocked-bg) var(--hatch);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  font-weight: 600;
}
</style>
