<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Status, Team } from '@tasuke/sdk';
import { ROLES, NO_OPEN_ESCALATIONS, edgeOf } from '../../utils/workflow-editor';
import type { Edge, Role } from '../../utils/workflow-editor';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The fields of one step of the workflow: where it leads, who can take it (minimum role, only the assignee, members of some teams) and what must hold (no open escalations). It is the one form
 * behind both ways of editing a step, the dialog of the list and the side panel of the canvas; the parent owns the frame (title, buttons, the `<form>` element) and calls `submit()`.
 * Adding chooses the target among the active statuses the origin has no step to yet (`initialTarget` comes chosen, as when an arrow is drawn on the canvas); editing keeps the target. A step
 * that leads to a SOLVED status needs the validator (golden rule 6): the box is checked and disabled, with the reason, and the step is always built with it (even one loaded without it). The
 * form only builds the step; the draft still flags a loaded graph the API would refuse. What it holds starts from its props when it is mounted: the parent mounts it again for another step.
 */
const props = defineProps<{
  from: Status | undefined;
  /** The step being edited, or `undefined` when a new one is added. */
  edge: Edge | undefined;
  /** The statuses a new step can lead to. */
  targets: readonly Status[];
  statuses: readonly Status[];
  teams: readonly Team[];
  /** The target a new step starts with, when the parent already knows it. */
  initialTarget?: string;
  /** The target chosen by the parent (the canvas panel has its own origin and target fields): the form shows no target field and builds the step towards it. */
  toStatusId?: string;
}>();
const emit = defineEmits<{ save: [edge: Edge] }>();
const { t } = useI18n();

const target = ref(props.edge === undefined && props.targets.some((status) => status.id === props.initialTarget) ? (props.initialTarget ?? '') : '');
const role = ref<string>(props.edge?.minimumRole ?? '');
const assigneeOnly = ref(props.edge?.assigneeOnly ?? false);
const teamIds = ref<string[]>([...(props.edge?.teamIds ?? [])]);
const validator = ref(props.edge?.validators.includes(NO_OPEN_ESCALATIONS) ?? false);
const targetError = ref<string>();

const chosenTarget = (): string => props.toStatusId ?? props.edge?.toStatusId ?? target.value;
const targetStatus = computed(() => props.statuses.find((status) => status.id === chosenTarget()));
const required = computed(() => targetStatus.value?.category === 'SOLVED');
const categoryOf = (status: Status): string => t(`tickets.category.${status.category}`);
const sortedTeams = computed(() => [...props.teams].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)));
const targetOptions = computed(() => props.targets.map((status) => ({ value: status.id, label: `${status.name} (${categoryOf(status)})` })));
const roleOptions = computed(() => ROLES.map((value) => ({ value, label: t(`config.roles.${value}`) })));

// A way into a SOLVED status always carries the validator; the user's own choice comes back when the target stops being one.
const validatorChecked = computed(() => required.value || validator.value);

const teamChecked = (id: string): boolean => teamIds.value.includes(id);
function toggleTeam(id: string, checked: boolean): void {
  teamIds.value = checked ? [...teamIds.value, id] : teamIds.value.filter((existing) => existing !== id);
}

function submit(): void {
  const from = props.from;
  const toStatusId = chosenTarget();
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

defineExpose({ submit });
</script>

<template>
  <template v-if="!edge && toStatusId === undefined">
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
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
  font-weight: 600;
}
</style>
