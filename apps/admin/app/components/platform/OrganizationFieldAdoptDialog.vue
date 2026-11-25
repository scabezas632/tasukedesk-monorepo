<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { BulkCustomFieldAdoptionResult, OrganizationCustomField } from '@tasuke/sdk';
import { adoptionOutcomeKey } from '../../utils/organization-fields';
import type { ProductChoice } from '../../utils/platform-admin';
import { problemCode } from '../../utils/problem';
import UiCheckbox from '../ui/UiCheckbox.vue';
import ConfigDialog from '../config/ConfigDialog.vue';

/**
 * ADR-0120 §2: «Usar en productos», the tenant admin's shortcut to adopt a field of the organization in several active products at once (at most 50, the API's bound).
 * Each adoption enters hidden in the product's form, so no form changes until that product's administrator picks a rule. The answer says, product by product and in
 * words, what happened: used from now on, already used, or why not.
 */
const MAX_PRODUCTS = 50;
const props = defineProps<{ field: OrganizationCustomField | undefined; products: readonly ProductChoice[]; adopt: (fieldId: string, productIds: string[]) => Promise<BulkCustomFieldAdoptionResult> }>();
const emit = defineEmits<{ close: [] }>();
const { t, te } = useI18n();

const chosen = ref<string[]>([]);
const busy = ref(false);
const error = ref<string>();
const result = ref<BulkCustomFieldAdoptionResult>();
/** The request whose answer the dialog waits for: another field, or closing, starts over, and the answer of an earlier one is dropped. */
let request = 0;
watch(
  () => props.field?.id,
  () => {
    request += 1;
    chosen.value = [];
    busy.value = false;
    error.value = undefined;
    result.value = undefined;
  },
);

const candidates = computed(() => props.products.filter((product) => product.active));
const toggle = (productId: string, on: boolean): void => {
  chosen.value = on ? [...chosen.value, productId] : chosen.value.filter((id) => id !== productId);
};
const nameOf = (productId: string): string => props.products.find((product) => product.id === productId)?.name ?? t('organizationFields.adopt.unknownProduct');

async function submit(): Promise<void> {
  const field = props.field;
  if (field === undefined) return;
  if (result.value !== undefined) {
    emit('close');
    return;
  }
  const mine = ++request;
  busy.value = true;
  error.value = undefined;
  try {
    // The products in the order the list shows them, whatever order they were ticked in.
    const answer = await props.adopt(field.id, candidates.value.filter((product) => chosen.value.includes(product.id)).map((product) => product.id));
    if (mine === request) result.value = answer;
  } catch (failure) {
    if (mine === request) error.value = problemCode(failure);
  } finally {
    if (mine === request) busy.value = false;
  }
}
</script>

<template>
  <ConfigDialog
    :open="field !== undefined"
    :title="t('organizationFields.adopt.title', { name: field?.label ?? '' })"
    :submit-label="result === undefined ? t('organizationFields.adopt.submit') : t('organizationFields.adopt.done')"
    :busy="busy"
    :disabled="result === undefined && (chosen.length === 0 || chosen.length > MAX_PRODUCTS)"
    :error="error"
    @submit="submit"
    @close="emit('close')"
  >
    <template v-if="result === undefined">
      <p class="adopt__hint">
        {{ t('organizationFields.adopt.hint') }}
      </p>
      <p
        v-if="candidates.length === 0"
        class="adopt__hint"
        data-part="adopt-none"
      >
        {{ t('organizationFields.adopt.none') }}
      </p>
      <fieldset
        v-else
        class="adopt__products"
      >
        <legend class="adopt__legend">
          {{ t('organizationFields.adopt.products', { max: MAX_PRODUCTS }) }}
        </legend>
        <UiCheckbox
          v-for="product in candidates"
          :key="product.id"
          :model-value="chosen.includes(product.id)"
          :label="product.name"
          data-part="adopt-product"
          @update:model-value="(on) => toggle(product.id, on)"
        />
      </fieldset>
    </template>
    <ul
      v-else
      class="adopt__results"
      role="status"
    >
      <li
        v-for="entry in result.products"
        :key="entry.productId"
        data-part="adopt-result"
        :data-outcome="entry.outcome"
      >
        <span class="adopt__product">{{ nameOf(entry.productId) }}</span>
        <span>{{ t(adoptionOutcomeKey(entry.outcome, (key) => te(key)), { key: field?.key ?? '' }) }}</span>
      </li>
    </ul>
  </ConfigDialog>
</template>

<style scoped>
.adopt__hint {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.adopt__products {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.adopt__legend {
  padding: 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

.adopt__results {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.adopt__results li {
  display: grid;
  gap: var(--space-1);
}

.adopt__product {
  font-weight: 600;
}
</style>
