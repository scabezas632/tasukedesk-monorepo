<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ProductUsages, ProductUsagesToDelete } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import type { ProductChoice } from '../../utils/platform-admin';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0115 §3: deleting an inactive product. It opens by reading what relates to it: tickets and escalations block it (it only closes); otherwise it lists what goes with it and the
 * agents who lose their role, and deletes once the product's name is typed. An active product is deactivated first. The API decides; its refusal is said in words.
 */
const props = defineProps<{ product: ProductChoice | undefined; loadUsages: (productId: string) => Promise<ProductUsages>; submit: SubmitAction }>();
const emit = defineEmits<{ close: [] }>();
const { t, te } = useI18n();

/** The kinds of what is deleted with the product, in the order they are said. */
const KINDS: ReadonlyArray<keyof ProductUsagesToDelete> = ['teams', 'statuses', 'topics', 'tags', 'workflowVersions', 'slaPolicies', 'automationRules', 'cannedResponses', 'reportDashboards', 'contacts', 'mailboxes', 'apiKeys', 'signatureFiles', 'widgetLogos', 'articles', 'courses', 'learningPaths', 'certificates'];

const usages = ref<ProductUsages>();
const loadError = ref<string>();
const typed = ref('');
const action = useDialogAction(props.submit);

// A reading that answers after the dialog moved on to another product (or closed) is dropped.
let reading = 0;
watch(
  () => props.product?.id,
  async (productId) => {
    const turn = ++reading;
    usages.value = undefined;
    loadError.value = undefined;
    typed.value = '';
    action.reset();
    if (productId === undefined) return;
    try {
      const read = await props.loadUsages(productId);
      if (turn === reading) usages.value = read;
    } catch (error) {
      if (turn === reading) loadError.value = problemCode(error);
    }
  },
  { immediate: true },
);

const active = computed(() => usages.value?.active === true || props.product?.active === true);
const blocked = computed(() => usages.value !== undefined && (usages.value.tickets.count > 0 || usages.value.escalations.count > 0));
const deletable = computed(() => usages.value !== undefined && !active.value && !blocked.value);
const confirmed = computed(() => props.product !== undefined && typed.value.trim() === props.product.name);
const toDelete = computed(() => {
  const counts = usages.value?.toDelete;
  if (counts === undefined) return [];
  const listed: Array<{ kind: string; text: string }> = KINDS.map((kind) => ({ kind, count: counts[kind] ?? 0 }))
    .filter(({ count }) => count > 0)
    .map(({ kind, count }) => ({ kind, text: t(`platform.products.deleteDialog.kinds.${kind}`, { count }, count) }));
  // ADR-0116 §10: the product leaves its groups, and its aliases in them go too.
  const groupAliases = usages.value?.groupAliases ?? 0;
  return groupAliases > 0 ? [...listed, { kind: 'groupAliases', text: t('platform.products.deleteDialog.kinds.groupAliases', { count: groupAliases }, groupAliases) }] : listed;
});
const blocking = computed(() => {
  const read = usages.value;
  if (read === undefined) return '';
  const said = (key: 'tickets' | 'escalations', count: { count: number; capped: boolean }): string =>
    count.capped ? t(`platform.products.deleteDialog.${key}Capped`, { count: count.count }) : t(`platform.products.deleteDialog.${key}`, { count: count.count }, count.count);
  const parts = [...(read.tickets.count > 0 ? [said('tickets', read.tickets)] : []), ...(read.escalations.count > 0 ? [said('escalations', read.escalations)] : [])];
  return t('platform.products.deleteDialog.blocking', { what: parts.join(t('platform.products.deleteDialog.and')) });
});
const message = (code: string): string => t(problemMessageKey(code, (key) => te(key)));

async function confirm(): Promise<void> {
  const product = props.product;
  if (product === undefined || !deletable.value || !confirmed.value) return;
  if (await action.run({ kind: 'product.delete', productId: product.id })) emit('close');
}
</script>

<template>
  <UiDialog
    :open="product !== undefined"
    :title="t('platform.products.deleteTitle', { product: product?.name ?? '' })"
    @close="emit('close')"
  >
    <div
      v-if="product !== undefined"
      class="usages"
      data-part="product-delete"
    >
      <p
        v-if="usages === undefined && loadError === undefined"
        class="cfg-muted"
        data-part="usages-loading"
      >
        {{ t('platform.products.deleteDialog.loading') }}
      </p>
      <UiNotice
        v-else-if="loadError !== undefined"
        tone="error"
        data-part="usages-error"
      >
        {{ message(loadError) }}
      </UiNotice>
      <UiNotice
        v-else-if="active"
        tone="warning"
        data-part="still-active"
      >
        {{ t('platform.products.deleteDialog.stillActive') }}
      </UiNotice>
      <UiNotice
        v-else-if="blocked"
        tone="warning"
        data-part="usage-blocking"
      >
        {{ blocking }}
      </UiNotice>
      <template v-else-if="usages !== undefined">
        <p>{{ t('platform.products.deleteDialog.text') }}</p>
        <div v-if="toDelete.length > 0">
          <p class="usages__head">
            {{ t('platform.products.deleteDialog.toDelete') }}
          </p>
          <ul
            class="usages__list"
            data-part="to-delete"
          >
            <li
              v-for="item in toDelete"
              :key="item.kind"
            >
              {{ item.text }}
            </li>
          </ul>
        </div>
        <p
          v-else
          class="cfg-muted"
        >
          {{ t('platform.products.deleteDialog.nothingElse') }}
        </p>
        <p
          v-if="usages.agentsLosingRole.length > 0"
          data-part="agents-losing-role"
        >
          {{ t('platform.products.deleteDialog.agentsLosingRole', { names: usages.agentsLosingRole.map((agent) => agent.name).join(', ') }) }}
        </p>
        <UiInput
          v-model="typed"
          data-part="confirm-name"
          :label="t('platform.products.deleteDialog.confirmLabel', { product: product.name })"
          autocomplete="off"
        />
      </template>
      <UiNotice
        v-if="action.error.value"
        tone="error"
        data-part="error"
      >
        {{ message(action.error.value) }}
      </UiNotice>
    </div>
    <template #footer>
      <template v-if="deletable">
        <UiButton
          variant="quiet"
          data-part="cancel"
          @click="emit('close')"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="submit"
          :busy="action.busy.value"
          :disabled="!confirmed"
          @click="confirm"
        >
          {{ t('platform.products.deleteDialog.submit') }}
        </UiButton>
      </template>
      <UiButton
        v-else
        variant="quiet"
        data-part="done"
        @click="emit('close')"
      >
        {{ t('common.close') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.usages {
  display: grid;
  gap: var(--space-3);
}

.usages p {
  margin: 0;
}

.usages__head {
  font-weight: 600;
}

.usages__list {
  margin: var(--space-1) 0 0;
  padding-inline-start: var(--space-5);
}
</style>
