<script setup lang="ts">
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemMessageKey } from '../../utils/problem';
import UiNotice from '../ui/UiNotice.vue';
import UiSwitch from '../ui/UiSwitch.vue';

/**
 * ADR-0110 §1, «Recibe solicitudes internas» (presentational): off by default. When it is on, the agents of the other products of the organization may open, from their tickets, a
 * request to this product, which its help desk works like any ticket; it is independent of the tickets of its customers. `receives` is what is saved: the switch shows it, and a
 * change is sent through `submit` (the API decides who may: the PRODUCT_ADMIN) and read again by the screen. A refusal is said under the switch.
 */
const props = defineProps<{ productId: string; productName: string; receives: boolean; submit: SubmitAction }>();
const { t, te } = useI18n();
const action = useDialogAction(props.submit);

const change = (value: boolean): void => {
  void action.run({ kind: 'product.internalRequests', productId: props.productId, receivesInternalRequests: value });
};
</script>

<template>
  <section
    class="internal-requests cfg-card"
    aria-labelledby="internal-requests-title"
    data-part="internal-requests"
  >
    <h2
      id="internal-requests-title"
      class="internal-requests__title"
    >
      {{ t('config.internalRequests.title') }}
    </h2>
    <UiSwitch
      :model-value="receives"
      :label="t('config.internalRequests.label')"
      :hint="t('config.internalRequests.hint', { product: productName })"
      :disabled="action.busy.value"
      @update:model-value="change"
    />
    <UiNotice
      v-if="action.error.value"
      tone="error"
      compact
      data-part="internal-requests-error"
    >
      {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
    </UiNotice>
  </section>
</template>

<style scoped>
/* A raised card on the canvas (`.cfg-card`), between the general data and the teams. */
.internal-requests {
  display: grid;
  gap: var(--space-3);
  margin-block-end: var(--space-4);
}

.internal-requests__title {
  margin: 0;
  font-size: var(--text-lg);
}
</style>
