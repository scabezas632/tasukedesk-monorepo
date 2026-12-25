<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { AVATAR_REMOVAL_REASONS, isAvatarRemovalReason } from '../../utils/platform-admin';
import type { AgentRow } from '../../utils/platform-admin';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiSelect from '../ui/UiSelect.vue';

/** Removing the image of another agent (ADR-0102 §2.10), with a reason of the closed set: the API keeps it in the audit and tells the agent. */
const props = defineProps<{ row: AgentRow | undefined; submit: SubmitAction }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();

const action = useDialogAction(props.submit);
const reason = ref('');
const reasonError = ref<string>();
const options = computed(() => AVATAR_REMOVAL_REASONS.map((value) => ({ value, label: t(`platform.agents.avatarRemovalReason.${value}`) })));
watch(
  () => props.row,
  (row) => {
    if (row === undefined) return;
    reason.value = '';
    reasonError.value = undefined;
    action.reset();
  },
);
async function remove(): Promise<void> {
  const row = props.row;
  if (row === undefined) return;
  const chosen = reason.value;
  if (!isAvatarRemovalReason(chosen)) return void (reasonError.value = t('platform.agents.removeAvatarReasonRequired'));
  reasonError.value = undefined;
  if (await action.run({ kind: 'agent.removeAvatar', agentId: row.id, reason: chosen })) emit('close');
}
</script>

<template>
  <ConfigDialog
    :open="row !== undefined"
    :title="t('platform.agents.removeAvatarTitle', { name: row?.name ?? '' })"
    :submit-label="t('platform.agents.removeAvatarSubmit')"
    :busy="action.busy.value"
    :error="action.error.value"
    @submit="remove"
    @close="emit('close')"
  >
    <p>{{ t('platform.agents.removeAvatarText', { name: row?.name ?? '' }) }}</p>
    <UiSelect
      v-model="reason"
      data-part="avatar-removal-reason"
      :label="t('platform.agents.removeAvatarReasonLabel')"
      :placeholder="t('platform.agents.removeAvatarReasonChoose')"
      :options="options"
      :error="reasonError"
    />
  </ConfigDialog>
</template>
