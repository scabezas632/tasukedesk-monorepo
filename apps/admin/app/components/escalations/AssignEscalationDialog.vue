<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ProductAgent } from '@tasuke/sdk';
import { agentMark } from '../../utils/select-marks';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * «Asignar» (ADR-0071 §2, §8): who holds the escalation from now on, among the active members of the team it is at. It only asks: the parent sends the request and says here why the
 * API refused (the API decides who may be chosen).
 */
const props = withDefaults(defineProps<{ open: boolean; agents: readonly ProductAgent[]; busy?: boolean; error?: string }>(), { busy: false, error: undefined });
const emit = defineEmits<{ submit: [agentId: string]; close: [] }>();
const { t } = useI18n();

const agentId = ref('');
watch(
  () => props.open,
  (open) => {
    if (open) agentId.value = '';
  },
  { immediate: true },
);
const options = computed(() => props.agents.map((agent) => ({ value: agent.id, label: agent.displayName, mark: agentMark(agent.displayName) })));

function submit(): void {
  if (agentId.value !== '') emit('submit', agentId.value);
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('escalations.dialog.assign.title')"
    :submit-label="t('escalations.dialog.assign.submit')"
    :busy="busy"
    :disabled="agentId === ''"
    :error="error"
    @submit="submit"
    @close="emit('close')"
  >
    <p
      v-if="agents.length === 0"
      data-part="no-members"
    >
      {{ t('escalations.dialog.assign.noMembers') }}
    </p>
    <UiSelect
      v-else
      id="assign-agent"
      v-model="agentId"
      :label="t('escalations.dialog.assign.agent')"
      :options="options"
      :placeholder="t('escalations.dialog.assign.choose')"
    />
  </ConfigDialog>
</template>
