<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ProductGroup } from '@tasuke/sdk';
import type { ProductChoice } from '../../utils/platform-admin';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { aliasCountOf, membersOf, nonMembersOf } from '../../utils/product-groups';
import type { GroupMember } from '../../utils/product-groups';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';

/**
 * The products of a group (ADR-0116 §4): membership alone decides what the group's widget offers, and a product may be in several groups. A product of the organization is added
 * here, and removed with a confirmation that says its aliases in this group go too (§10); the tickets that came in through the group keep it. The API decides the limit and who may.
 */
const props = defineProps<{ group: ProductGroup; products: readonly ProductChoice[]; submit: SubmitAction }>();
const { t } = useI18n();

const members = computed(() => membersOf(props.group.memberIds, props.products));
const candidates = computed(() => nonMembersOf(props.group.memberIds, props.products));
const nameOf = (member: GroupMember): string => member.product?.name ?? t('platform.productGroups.members.unknownProduct');
const choiceLabel = (product: ProductChoice): string =>
  product.active ? `${product.name} (${product.prefix})` : t('platform.productGroups.members.inactiveChoice', { product: product.name, prefix: product.prefix });

const adding = ref(false);
const addAction = useDialogAction(props.submit);
const chosen = ref('');
const chosenError = ref<string>();
function openAdd(): void {
  if (candidates.value.length === 0) return;
  chosen.value = '';
  chosenError.value = undefined;
  addAction.reset();
  adding.value = true;
}
async function add(): Promise<void> {
  if (chosen.value === '') return void (chosenError.value = t('platform.productGroups.members.productEmpty'));
  chosenError.value = undefined;
  if (await addAction.run({ kind: 'productGroup.addMember', groupId: props.group.id, productId: chosen.value })) adding.value = false;
}

const removing = ref<GroupMember>();
const removeAction = useDialogAction(props.submit);
const removedAliases = computed(() => (removing.value === undefined ? 0 : aliasCountOf(props.group.aliases, removing.value.id)));
function openRemove(member: GroupMember): void {
  removing.value = member;
  removeAction.reset();
}
async function remove(): Promise<void> {
  const member = removing.value;
  if (member === undefined) return;
  if (await removeAction.run({ kind: 'productGroup.removeMember', groupId: props.group.id, productId: member.id })) removing.value = undefined;
}
</script>

<template>
  <section
    class="members"
    :aria-label="t('platform.productGroups.members.title')"
  >
    <header class="members__head">
      <h2 class="members__title">
        {{ t('platform.productGroups.members.title') }}
      </h2>
      <UiButton
        variant="secondary"
        data-part="add-member"
        :blocked="candidates.length === 0"
        :blocked-reason="candidates.length === 0 ? t('platform.productGroups.members.noneToAdd') : undefined"
        @click="openAdd"
      >
        {{ t('platform.productGroups.members.add') }}
      </UiButton>
    </header>

    <UiState
      v-if="members.length === 0"
      kind="empty"
      :title="t('platform.productGroups.members.empty.title')"
      :description="t('platform.productGroups.members.empty.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('platform.productGroups.members.title')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('platform.productGroups.members.columns.product') }}
          </th>
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('platform.productGroups.members.columns.prefix') }}
          </th>
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('platform.productGroups.members.columns.aliases') }}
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
          v-for="member in members"
          :key="member.id"
          role="row"
        >
          <td
            role="cell"
            :data-label="t('platform.productGroups.members.columns.product')"
          >
            <span
              class="cfg-strong"
              data-part="name"
            >{{ nameOf(member) }}</span>
          </td>
          <td
            role="cell"
            :data-label="t('platform.productGroups.members.columns.prefix')"
          >
            <span data-part="prefix">{{ member.product?.prefix ?? '' }}</span>
          </td>
          <td
            role="cell"
            :data-label="t('platform.productGroups.members.columns.aliases')"
          >
            <span data-part="aliases">{{ aliasCountOf(group.aliases, member.id) }}</span>
          </td>
          <td
            role="cell"
            :data-label="t('config.actions')"
          >
            <div class="cfg-actions">
              <UiButton
                variant="quiet"
                data-part="remove"
                :aria-label="t('platform.productGroups.members.removeOf', { product: nameOf(member) })"
                @click="openRemove(member)"
              >
                {{ t('platform.productGroups.members.remove') }}
              </UiButton>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <ConfigDialog
      :open="adding"
      :title="t('platform.productGroups.members.addTitle', { group: group.name })"
      :submit-label="t('platform.productGroups.members.addSubmit')"
      :busy="addAction.busy.value"
      :error="addAction.error.value"
      @submit="add"
      @close="adding = false"
    >
      <UiSelect
        v-model="chosen"
        :label="t('platform.productGroups.members.productLabel')"
        :placeholder="t('platform.productGroups.members.productPlaceholder')"
        :options="candidates.map((product) => ({ value: product.id, label: choiceLabel(product) }))"
      />
      <p
        v-if="chosenError !== undefined"
        class="members__error"
        aria-live="polite"
      >
        {{ chosenError }}
      </p>
    </ConfigDialog>

    <ConfigDialog
      :open="removing !== undefined"
      :title="t('platform.productGroups.members.removeTitle', { product: removing === undefined ? '' : nameOf(removing) })"
      :submit-label="t('platform.productGroups.members.removeSubmit')"
      :busy="removeAction.busy.value"
      :error="removeAction.error.value"
      @submit="remove"
      @close="removing = undefined"
    >
      <div class="consequences">
        <p
          v-if="removedAliases > 0"
          data-part="remove-aliases"
        >
          {{ t('platform.productGroups.members.removeAliases', { count: removedAliases }, removedAliases) }}
        </p>
        <p>{{ t('platform.productGroups.members.removeText') }}</p>
      </div>
    </ConfigDialog>
  </section>
</template>

<style scoped>
.members {
  display: grid;
  gap: var(--space-3);
}

.members__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.members__title {
  margin: 0;
  font-size: var(--text-lg);
}

.members__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.consequences {
  display: grid;
  gap: var(--space-2);
}

.consequences p {
  margin: 0;
}
</style>
