<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ProductGroupSummary } from '@tasuke/sdk';
import type { ProductChoice } from '../../utils/platform-admin';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { membersOf, productGroupAddress } from '../../utils/product-groups';
import type { CreatedProductGroup } from '../../utils/product-groups';
import { cleanProductName } from '../../utils/products';
import ConfigDialog from '../config/ConfigDialog.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiState from '../ui/UiState.vue';

/**
 * The product groups of the organization, for its administrator (ADR-0116 §1): each with its products, how many aliases it offers and whether it verifies customers yet. A group is
 * created, renamed and deleted here; its identity and its products are configured on its own page. A group's name follows a product's rules (1 to 100 characters).
 */
const props = defineProps<{
  groups: readonly ProductGroupSummary[];
  products: readonly ProductChoice[];
  createGroup: (name: string) => Promise<CreatedProductGroup>;
  submit: SubmitAction;
}>();
const emit = defineEmits<{ created: [groupId: string] }>();
const { t } = useI18n();

const rows = computed(() => [...props.groups].sort((a, b) => a.name.localeCompare(b.name)));
const membersText = (group: ProductGroupSummary): string => {
  const names = membersOf(group.memberIds, props.products).map((member) => member.product?.name ?? t('platform.productGroups.members.unknownProduct'));
  return names.length === 0 ? t('platform.productGroups.noMembers') : names.join(', ');
};

const NAME_REASON = { EMPTY: 'platform.productGroups.nameEmpty', TOO_LONG: 'platform.productGroups.nameTooLong' } as const;

const creating = ref(false);
const busy = ref(false);
const name = ref('');
const nameError = ref<string>();
const formError = ref<string>();
function openCreate(): void {
  name.value = '';
  nameError.value = undefined;
  formError.value = undefined;
  creating.value = true;
}
async function create(): Promise<void> {
  if (busy.value) return;
  const cleaned = cleanProductName(name.value);
  nameError.value = cleaned.ok ? undefined : t(NAME_REASON[cleaned.reason]);
  formError.value = undefined;
  if (!cleaned.ok) return;
  busy.value = true;
  try {
    const outcome = await props.createGroup(cleaned.value);
    if (!outcome.ok) return void (formError.value = outcome.code);
    creating.value = false;
    emit('created', outcome.id);
  } finally {
    busy.value = false;
  }
}

// Renaming: the same name asks for nothing.
const renaming = ref<ProductGroupSummary>();
const renameAction = useDialogAction(props.submit);
const renameDraft = ref('');
const renameError = ref<string>();
function openRename(group: ProductGroupSummary): void {
  renaming.value = group;
  renameDraft.value = group.name;
  renameError.value = undefined;
  renameAction.reset();
}
async function rename(): Promise<void> {
  const group = renaming.value;
  if (group === undefined) return;
  const cleaned = cleanProductName(renameDraft.value);
  if (!cleaned.ok) return void (renameError.value = t(NAME_REASON[cleaned.reason]));
  renameError.value = undefined;
  if (cleaned.value === group.name) return void (renaming.value = undefined);
  if (await renameAction.run({ kind: 'productGroup.rename', groupId: group.id, name: cleaned.value })) renaming.value = undefined;
}

// Deleting (ADR-0116 §10): its aliases go with it; the tickets that came in through it keep it. The rules a deletion pauses are listed here by T16.
const deleting = ref<ProductGroupSummary>();
const deleteAction = useDialogAction(props.submit);
function openDelete(group: ProductGroupSummary): void {
  deleting.value = group;
  deleteAction.reset();
}
async function remove(): Promise<void> {
  const group = deleting.value;
  if (group === undefined) return;
  if (await deleteAction.run({ kind: 'productGroup.delete', groupId: group.id })) deleting.value = undefined;
}
</script>

<template>
  <div class="panel">
    <ConfigPageAction>
      <UiButton
        data-part="new-group"
        @click="openCreate"
      >
        {{ t('platform.productGroups.create') }}
      </UiButton>
    </ConfigPageAction>

    <UiState
      v-if="rows.length === 0"
      kind="empty"
      :title="t('platform.productGroups.empty.title')"
      :description="t('platform.productGroups.empty.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('platform.productGroups.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('platform.productGroups.columns.group') }}
          </th>
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('platform.productGroups.columns.members') }}
          </th>
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('platform.productGroups.columns.aliases') }}
          </th>
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('platform.productGroups.columns.identity') }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="cfg-table__actions"
          >
            {{ t('config.actions') }}
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr
          v-for="group in rows"
          :key="group.id"
          role="row"
        >
          <td
            role="cell"
            :data-label="t('platform.productGroups.columns.group')"
          >
            <NuxtLink
              class="cfg-strong"
              data-part="name"
              :to="productGroupAddress(group.id)"
            >
              {{ group.name }}
            </NuxtLink>
          </td>
          <td
            role="cell"
            :data-label="t('platform.productGroups.columns.members')"
          >
            <span data-part="members">{{ membersText(group) }}</span>
          </td>
          <td
            role="cell"
            :data-label="t('platform.productGroups.columns.aliases')"
          >
            <span data-part="aliases">{{ group.aliasCount }}</span>
          </td>
          <td
            role="cell"
            :data-label="t('platform.productGroups.columns.identity')"
          >
            <span
              v-if="group.customerIdentityConfigured"
              data-part="identity"
            >{{ t('platform.productGroups.identityConfigured') }}</span>
            <span
              v-else
              class="cfg-tag cfg-tag--archived"
              data-part="identity"
            >{{ t('platform.productGroups.identityMissing') }}</span>
          </td>
          <td
            role="cell"
            :data-label="t('config.actions')"
          >
            <div class="cfg-actions">
              <UiButton
                variant="quiet"
                data-part="rename"
                :aria-label="t('platform.productGroups.renameOf', { group: group.name })"
                @click="openRename(group)"
              >
                {{ t('platform.productGroups.rename') }}
              </UiButton>
              <UiButton
                variant="quiet"
                data-part="delete"
                :aria-label="t('platform.productGroups.deleteOf', { group: group.name })"
                @click="openDelete(group)"
              >
                {{ t('platform.productGroups.delete') }}
              </UiButton>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <ConfigDialog
      :open="creating"
      :title="t('platform.productGroups.createTitle')"
      :submit-label="t('platform.productGroups.createSubmit')"
      :busy="busy"
      :error="formError"
      @submit="create"
      @close="creating = false"
    >
      <p class="cfg-muted">
        {{ t('platform.productGroups.createText') }}
      </p>
      <UiInput
        v-model="name"
        :label="t('platform.productGroups.nameLabel')"
        required
        :error="nameError"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="renaming !== undefined"
      :title="t('platform.productGroups.renameTitle', { group: renaming?.name ?? '' })"
      :submit-label="t('platform.productGroups.renameSubmit')"
      :busy="renameAction.busy.value"
      :error="renameAction.error.value"
      @submit="rename"
      @close="renaming = undefined"
    >
      <UiInput
        v-model="renameDraft"
        :label="t('platform.productGroups.nameLabel')"
        required
        :error="renameError"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="deleting !== undefined"
      :title="t('platform.productGroups.deleteTitle', { group: deleting?.name ?? '' })"
      :submit-label="t('platform.productGroups.deleteSubmit')"
      :busy="deleteAction.busy.value"
      :error="deleteAction.error.value"
      @submit="remove"
      @close="deleting = undefined"
    >
      <div
        v-if="deleting !== undefined"
        class="consequences"
        data-part="delete-consequences"
      >
        <p
          v-if="deleting.aliasCount > 0"
          data-part="delete-aliases"
        >
          {{ t('platform.productGroups.deleteAliases', { count: deleting.aliasCount }, deleting.aliasCount) }}
        </p>
        <p>{{ t('platform.productGroups.deleteText') }}</p>
      </div>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.panel {
  display: grid;
  gap: var(--space-3);
}

.consequences {
  display: grid;
  gap: var(--space-2);
}

.consequences p {
  margin: 0;
}
</style>
