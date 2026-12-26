<script setup lang="ts">
import { ref, watch } from 'vue';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { usePeopleRoles } from '../../composables/usePeopleRoles';
import { applicationOfRole, isDojoRole } from '../../utils/platform-admin';
import type { AgentRow, PanelRole, RoleOfRow } from '../../utils/platform-admin';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiOptionCards from '../ui/UiOptionCards.vue';

/** «Cambiar el rol»: the roles of that application, each explained; the same request as giving one (the API changes the role when there is one). */
const props = defineProps<{ changing: { readonly row: AgentRow; readonly role: RoleOfRow } | undefined; submit: SubmitAction }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();
const roleCards = usePeopleRoles();

const action = useDialogAction(props.submit);
const changeTo = ref<PanelRole>('AGENT');
watch(
  () => props.changing,
  (changing) => {
    if (changing === undefined) return;
    changeTo.value = changing.role.role;
    action.reset();
  },
);
async function change(): Promise<void> {
  const current = props.changing;
  if (current === undefined) return;
  // «Publicador» is the only role of Shirase: it is given or removed, never changed.
  if (changeTo.value === current.role.role || changeTo.value === 'PUBLISHER') return emit('close');
  const [role, target] = [changeTo.value, { agentId: current.row.id, productId: current.role.productId }];
  if (await action.run(isDojoRole(role) ? { kind: 'agent.changeKnowledgeRole', ...target, role } : { kind: 'agent.changeRole', ...target, role })) emit('close');
}
</script>

<template>
  <ConfigDialog
    :open="changing !== undefined"
    :title="t('platform.agents.changeRoleTitle', { name: changing?.row.name ?? '', product: changing?.role.productName ?? '' })"
    :submit-label="t('platform.agents.changeRoleSubmit')"
    :busy="action.busy.value"
    :error="action.error.value"
    @submit="change"
    @close="emit('close')"
  >
    <UiOptionCards
      v-if="changing"
      v-model="changeTo"
      data-part="role-choice"
      stacked
      name="change-role"
      :legend="t('platform.agents.roleLabel')"
      :options="roleCards(applicationOfRole(changing.role.role))"
    />
  </ConfigDialog>
</template>
