<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ProductGroup, ProductGroupAlias } from '@tasuke/sdk';
import type { ProductChoice } from '../../utils/platform-admin';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemMessageKey } from '../../utils/problem';
import { movedIds } from '../../utils/moved-ids';
import { membersOf } from '../../utils/product-groups';
import type { GroupProductTopics, GroupTopic } from '../../utils/product-groups';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import UiStateTag from '../ui/UiStateTag.vue';

/**
 * The aliases of a group (ADR-0116 §6, §10): what the customer picks first in the group's widget, in the order set here. Each one points to a product of the group and one of its
 * level-1 topics, and is named after the topic unless renamed. One whose product is inactive or whose topic is archived is kept but not offered, and is marked so. Removing one
 * pauses the automation rules that name it (§14). The API decides who may and whether a label is free.
 */
const props = defineProps<{ group: ProductGroup; products: readonly ProductChoice[]; topics: readonly GroupProductTopics[]; submit: SubmitAction }>();
const { t, te } = useI18n();

const LABEL_MAX = 100;
const byName = (a: GroupTopic, b: GroupTopic): number => a.name.localeCompare(b.name);
const topicsOf = (productId: string): readonly GroupTopic[] | null => props.topics.find((entry) => entry.productId === productId)?.topics ?? null;
const activeTopicsOf = (productId: string): GroupTopic[] => (topicsOf(productId) ?? []).filter((topic) => !topic.archived).sort(byName);
const productName = (productId: string): string => props.products.find((product) => product.id === productId)?.name ?? t('platform.productGroups.members.unknownProduct');
const topicName = (alias: ProductGroupAlias): string => topicsOf(alias.productId)?.find((topic) => topic.id === alias.topicId)?.name ?? t('platform.productGroups.aliases.unknownTopic');
const hasUnavailable = computed(() => props.group.aliases.some((alias) => !alias.available));

/** The products of the group an alias can point to: the ones with an active level-1 topic the agent can read, by name. */
const productChoices = computed(() =>
  membersOf(props.group.memberIds, props.products).flatMap((member) =>
    member.product !== undefined && activeTopicsOf(member.id).length > 0 ? [{ value: member.id, label: `${member.product.name} (${member.product.prefix})` }] : [],
  ),
);

const adding = ref(false);
const addAction = useDialogAction(props.submit);
const chosenProduct = ref('');
const chosenTopic = ref('');
const newLabel = ref('');
/** Whether the administrator wrote the label: until then, and again once they clear it, it is the chosen topic's name. */
const labelWritten = ref(false);
const addError = ref<string>();
const topicChoices = computed(() => (chosenProduct.value === '' ? [] : activeTopicsOf(chosenProduct.value).map((topic) => ({ value: topic.id, label: topic.name }))));
watch(chosenProduct, () => {
  chosenTopic.value = '';
});
// The label is the chosen topic's name (§6), of the product chosen now, while the administrator has not written another one.
watch([chosenProduct, chosenTopic], ([productId, topicId]) => {
  if (!labelWritten.value) newLabel.value = activeTopicsOf(productId).find((topic) => topic.id === topicId)?.name ?? '';
});
function writeLabel(value: string): void {
  newLabel.value = value;
  labelWritten.value = value.trim() !== '';
}
function openAdd(): void {
  if (productChoices.value.length === 0) return;
  chosenProduct.value = '';
  chosenTopic.value = '';
  newLabel.value = '';
  labelWritten.value = false;
  addError.value = undefined;
  addAction.reset();
  adding.value = true;
}
async function add(): Promise<void> {
  if (chosenProduct.value === '' || chosenTopic.value === '') return void (addError.value = t('platform.productGroups.aliases.topicEmpty'));
  const label = newLabel.value.trim();
  if (label.length > LABEL_MAX) return void (addError.value = t('platform.productGroups.aliases.labelTooLong'));
  addError.value = undefined;
  const action = { kind: 'productGroup.addAlias', groupId: props.group.id, productId: chosenProduct.value, topicId: chosenTopic.value, ...(label === '' ? {} : { label }) } as const;
  if (await addAction.run(action)) adding.value = false;
}

const renaming = ref<ProductGroupAlias>();
const renameAction = useDialogAction(props.submit);
const renamed = ref('');
const renameError = ref<string>();
function openRename(alias: ProductGroupAlias): void {
  renaming.value = alias;
  renamed.value = alias.label;
  renameError.value = undefined;
  renameAction.reset();
}
async function rename(): Promise<void> {
  const alias = renaming.value;
  if (alias === undefined) return;
  const label = renamed.value.trim();
  if (label === '') return void (renameError.value = t('platform.productGroups.aliases.labelEmpty'));
  if (label.length > LABEL_MAX) return void (renameError.value = t('platform.productGroups.aliases.labelTooLong'));
  renameError.value = undefined;
  if (await renameAction.run({ kind: 'productGroup.renameAlias', groupId: props.group.id, aliasId: alias.id, label })) renaming.value = undefined;
}

const moving = ref(false);
const orderError = ref<string>();
async function move(alias: ProductGroupAlias, offset: -1 | 1): Promise<void> {
  const aliasIds = movedIds(
    props.group.aliases.map((item) => item.id),
    alias.id,
    offset,
  );
  if (aliasIds === undefined || moving.value) return;
  moving.value = true;
  orderError.value = undefined;
  try {
    const outcome = await props.submit({ kind: 'productGroup.reorderAliases', groupId: props.group.id, aliasIds });
    if (!outcome.ok) orderError.value = t(problemMessageKey(outcome.code ?? 'UNKNOWN', (key) => te(key)));
  } finally {
    moving.value = false;
  }
}

const removing = ref<ProductGroupAlias>();
const removeAction = useDialogAction(props.submit);
function openRemove(alias: ProductGroupAlias): void {
  removing.value = alias;
  removeAction.reset();
}
async function remove(): Promise<void> {
  const alias = removing.value;
  if (alias === undefined) return;
  if (await removeAction.run({ kind: 'productGroup.removeAlias', groupId: props.group.id, aliasId: alias.id })) removing.value = undefined;
}
</script>

<template>
  <section
    class="aliases"
    data-part="group-aliases"
    :aria-label="t('platform.productGroups.aliases.title')"
  >
    <header class="aliases__head">
      <div class="aliases__intro">
        <h2 class="aliases__title">
          {{ t('platform.productGroups.aliases.title') }}
        </h2>
        <p class="aliases__text">
          {{ t('platform.productGroups.aliases.description') }}
        </p>
      </div>
      <UiButton
        variant="secondary"
        data-part="add-alias"
        :blocked="productChoices.length === 0"
        :blocked-reason="productChoices.length === 0 ? t('platform.productGroups.aliases.noneToAdd') : undefined"
        @click="openAdd"
      >
        {{ t('platform.productGroups.aliases.add') }}
      </UiButton>
    </header>

    <UiNotice
      v-if="orderError !== undefined"
      tone="error"
      data-part="order-error"
    >
      {{ orderError }}
    </UiNotice>
    <UiState
      v-if="group.aliases.length === 0"
      kind="empty"
      :title="t('platform.productGroups.aliases.empty.title')"
      :description="t('platform.productGroups.aliases.empty.text')"
    />
    <template v-else>
      <table
        class="cfg-table"
        role="table"
        :aria-label="t('platform.productGroups.aliases.title')"
      >
        <thead role="rowgroup">
          <tr role="row">
            <th
              scope="col"
              role="columnheader"
            >
              {{ t('platform.productGroups.aliases.columns.order') }}
            </th>
            <th
              scope="col"
              role="columnheader"
            >
              {{ t('platform.productGroups.aliases.columns.label') }}
            </th>
            <th
              scope="col"
              role="columnheader"
            >
              {{ t('platform.productGroups.aliases.columns.product') }}
            </th>
            <th
              scope="col"
              role="columnheader"
            >
              {{ t('platform.productGroups.aliases.columns.topic') }}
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
            v-for="(alias, index) in group.aliases"
            :key="alias.id"
            role="row"
          >
            <td
              role="cell"
              :data-label="t('platform.productGroups.aliases.columns.order')"
            >
              <div class="aliases__order">
                <UiButton
                  variant="quiet"
                  data-part="move-up"
                  :disabled="index === 0 || moving"
                  :aria-label="t('platform.productGroups.aliases.moveUp', { alias: alias.label })"
                  @click="move(alias, -1)"
                >
                  ↑
                </UiButton>
                <UiButton
                  variant="quiet"
                  data-part="move-down"
                  :disabled="index === group.aliases.length - 1 || moving"
                  :aria-label="t('platform.productGroups.aliases.moveDown', { alias: alias.label })"
                  @click="move(alias, 1)"
                >
                  ↓
                </UiButton>
              </div>
            </td>
            <td
              role="cell"
              :data-label="t('platform.productGroups.aliases.columns.label')"
            >
              <span
                class="cfg-strong"
                data-part="label"
              >{{ alias.label }}</span>
              <UiStateTag
                v-if="!alias.available"
                state="unavailable"
                :label="t('platform.productGroups.aliases.unavailable')"
                data-part="unavailable"
              />
            </td>
            <td
              role="cell"
              :data-label="t('platform.productGroups.aliases.columns.product')"
            >
              <span data-part="product">{{ productName(alias.productId) }}</span>
            </td>
            <td
              role="cell"
              :data-label="t('platform.productGroups.aliases.columns.topic')"
            >
              <span data-part="topic">{{ topicName(alias) }}</span>
            </td>
            <td
              role="cell"
              :data-label="t('config.actions')"
            >
              <div class="cfg-actions">
                <UiButton
                  variant="quiet"
                  data-part="rename"
                  :aria-label="t('platform.productGroups.aliases.renameOf', { alias: alias.label })"
                  @click="openRename(alias)"
                >
                  {{ t('platform.productGroups.aliases.rename') }}
                </UiButton>
                <UiButton
                  variant="quiet"
                  data-part="remove"
                  :aria-label="t('platform.productGroups.aliases.removeOf', { alias: alias.label })"
                  @click="openRemove(alias)"
                >
                  {{ t('platform.productGroups.aliases.remove') }}
                </UiButton>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <p
        v-if="hasUnavailable"
        class="aliases__text"
        data-part="unavailable-text"
      >
        {{ t('platform.productGroups.aliases.unavailableText') }}
      </p>
    </template>

    <ConfigDialog
      :open="adding"
      :title="t('platform.productGroups.aliases.addTitle', { group: group.name })"
      :submit-label="t('platform.productGroups.aliases.addSubmit')"
      :busy="addAction.busy.value"
      :error="addAction.error.value"
      @submit="add"
      @close="adding = false"
    >
      <UiSelect
        v-model="chosenProduct"
        :label="t('platform.productGroups.aliases.productLabel')"
        :placeholder="t('platform.productGroups.aliases.productPlaceholder')"
        :options="productChoices"
      />
      <UiSelect
        v-model="chosenTopic"
        :label="t('platform.productGroups.aliases.topicLabel')"
        :placeholder="t('platform.productGroups.aliases.topicPlaceholder')"
        :options="topicChoices"
        :disabled="chosenProduct === ''"
      />
      <UiInput
        :model-value="newLabel"
        data-part="alias-label"
        :label="t('platform.productGroups.aliases.labelLabel')"
        :hint="t('platform.productGroups.aliases.labelHint')"
        :maxlength="LABEL_MAX"
        @update:model-value="writeLabel"
      />
      <p
        v-if="addError !== undefined"
        class="aliases__error"
        aria-live="polite"
      >
        {{ addError }}
      </p>
    </ConfigDialog>

    <ConfigDialog
      :open="renaming !== undefined"
      :title="t('platform.productGroups.aliases.renameTitle', { alias: renaming?.label ?? '' })"
      :submit-label="t('platform.productGroups.aliases.renameSubmit')"
      :busy="renameAction.busy.value"
      :error="renameAction.error.value"
      @submit="rename"
      @close="renaming = undefined"
    >
      <UiInput
        v-model="renamed"
        :label="t('platform.productGroups.aliases.labelLabel')"
        :hint="t('platform.productGroups.aliases.renameHint')"
        :error="renameError"
        :maxlength="LABEL_MAX"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="removing !== undefined"
      :title="t('platform.productGroups.aliases.removeTitle', { alias: removing?.label ?? '' })"
      :submit-label="t('platform.productGroups.aliases.removeSubmit')"
      :busy="removeAction.busy.value"
      :error="removeAction.error.value"
      @submit="remove"
      @close="removing = undefined"
    >
      <div class="consequences">
        <p>{{ t('platform.productGroups.aliases.removeText') }}</p>
        <p data-part="remove-rules">
          {{ t('platform.productGroups.aliases.removeRules') }}
        </p>
      </div>
    </ConfigDialog>
  </section>
</template>

<style scoped>
.aliases {
  display: grid;
  gap: var(--space-3);
}

.aliases__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2);
}

.aliases__intro {
  display: grid;
  gap: var(--space-1);
}

.aliases__title {
  margin: 0;
  font-size: var(--text-lg);
}

.aliases__text {
  margin: 0;
  color: var(--color-ink-muted);
}

.aliases__order {
  display: flex;
  gap: var(--space-1);
}

.aliases__error {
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
