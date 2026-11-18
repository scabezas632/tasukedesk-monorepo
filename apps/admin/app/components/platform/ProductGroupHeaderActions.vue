<script setup lang="ts">
import { ref } from 'vue';
import type { ProductGroup } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { cleanProductName } from '../../utils/products';
import ConfigDialog from '../config/ConfigDialog.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';

/**
 * «Renombrar» and «Eliminar grupo» in the header of a group's page (ADR-0116 §1, §10), with the same dialogs and rules as the list of groups: the same name asks for nothing, and a
 * deletion says how many aliases go with it. A deleted group is not there to show: the page goes back to the list (`deleted`).
 */
const props = defineProps<{ group: Pick<ProductGroup, 'id' | 'name' | 'aliases'>; submit: SubmitAction }>();
const emit = defineEmits<{ deleted: [] }>();
const { t } = useI18n();

const NAME_REASON = { EMPTY: 'platform.productGroups.nameEmpty', TOO_LONG: 'platform.productGroups.nameTooLong' } as const;

const renaming = ref(false);
const renameAction = useDialogAction(props.submit);
const draft = ref('');
const nameError = ref<string>();
function openRename(): void {
  draft.value = props.group.name;
  nameError.value = undefined;
  renameAction.reset();
  renaming.value = true;
}
async function rename(): Promise<void> {
  const cleaned = cleanProductName(draft.value);
  if (!cleaned.ok) return void (nameError.value = t(NAME_REASON[cleaned.reason]));
  nameError.value = undefined;
  if (cleaned.value === props.group.name) return void (renaming.value = false);
  if (await renameAction.run({ kind: 'productGroup.rename', groupId: props.group.id, name: cleaned.value })) renaming.value = false;
}

const deleting = ref(false);
const deleteAction = useDialogAction(props.submit);
function openDelete(): void {
  deleteAction.reset();
  deleting.value = true;
}
async function remove(): Promise<void> {
  if (!(await deleteAction.run({ kind: 'productGroup.delete', groupId: props.group.id }))) return;
  deleting.value = false;
  emit('deleted');
}
</script>

<template>
  <ConfigPageAction>
    <UiButton
      variant="secondary"
      data-part="group-rename"
      @click="openRename"
    >
      {{ t('platform.productGroups.rename') }}
    </UiButton>
    <UiButton
      variant="secondary"
      data-part="group-delete"
      @click="openDelete"
    >
      {{ t('platform.productGroups.deleteSubmit') }}
    </UiButton>
  </ConfigPageAction>

  <ConfigDialog
    :open="renaming"
    :title="t('platform.productGroups.renameTitle', { group: group.name })"
    :submit-label="t('platform.productGroups.renameSubmit')"
    :busy="renameAction.busy.value"
    :error="renameAction.error.value"
    @submit="rename"
    @close="renaming = false"
  >
    <UiInput
      v-model="draft"
      :label="t('platform.productGroups.nameLabel')"
      required
      :error="nameError"
    />
  </ConfigDialog>

  <ConfigDialog
    :open="deleting"
    :title="t('platform.productGroups.deleteTitle', { group: group.name })"
    :submit-label="t('platform.productGroups.deleteSubmit')"
    :busy="deleteAction.busy.value"
    :error="deleteAction.error.value"
    @submit="remove"
    @close="deleting = false"
  >
    <div
      class="consequences"
      data-part="delete-consequences"
    >
      <p
        v-if="group.aliases.length > 0"
        data-part="delete-aliases"
      >
        {{ t('platform.productGroups.deleteAliases', { count: group.aliases.length }, group.aliases.length) }}
      </p>
      <p>{{ t('platform.productGroups.deleteText') }}</p>
    </div>
  </ConfigDialog>
</template>

<style scoped>
.consequences {
  display: grid;
  gap: var(--space-2);
}

.consequences p {
  margin: 0;
}
</style>
