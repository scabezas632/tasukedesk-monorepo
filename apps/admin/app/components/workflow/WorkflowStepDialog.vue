<script setup lang="ts">
import { useTemplateRef } from 'vue';
import type { Status, Team } from '@tasuke/sdk';
import type { Edge } from '../../utils/workflow-editor';
import ConfigDialog from '../config/ConfigDialog.vue';
import WorkflowStepForm from './WorkflowStepForm.vue';

/**
 * The dialog of one step of the workflow, as the list editor opens it: the title says which step, the fields are the shared step form (`WorkflowStepForm`, also in the canvas's side panel),
 * and nothing can be added when the origin has a step to every status already. The form is mounted again on every opening, so what was typed never carries over.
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
const form = useTemplateRef<InstanceType<typeof WorkflowStepForm>>('form');

const nameOf = (id: string): string => props.statuses.find((status) => status.id === id)?.name ?? '—';
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="edge ? t('config.workflow.step.editTitle', { from: from?.name ?? '—', to: nameOf(edge.toStatusId) }) : t('config.workflow.step.addTitle', { status: from?.name ?? '—' })"
    :submit-label="edge ? t('config.workflow.step.submitEdit') : t('config.workflow.step.submitAdd')"
    :disabled="!edge && targets.length === 0"
    @submit="form?.submit()"
    @close="emit('close')"
  >
    <WorkflowStepForm
      v-if="open"
      ref="form"
      :from="from"
      :edge="edge"
      :targets="targets"
      :statuses="statuses"
      :teams="teams"
      @save="(edge) => emit('save', edge)"
    />
  </ConfigDialog>
</template>
