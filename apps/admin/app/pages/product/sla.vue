<script setup lang="ts">
import { computed } from 'vue';
import type { ProductSla, UpdateProductSlaRequest } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import SlaPanel from '../../components/config/SlaPanel.vue';
import { problemCode } from '../../utils/problem';
import { saveSla } from '../../utils/sla';
import type { SlaSaveOutcome } from '../../utils/sla';
import { pushToast } from '../../utils/toasts';

const { t } = useI18n();
const api = useApi();
// The screen is the product administrator's, like every product configuration screen (ADR-0017): who is not one sees why, not the form.
const { productId, productName, state: baseState, code: baseCode, retry } = useConfigScreen();

// The SLA of the product (ADR-0058): read once the product is known, saved whole, read again after a save.
const { data: sla, error: slaError, refresh } = useAsyncData(
  () => `sla-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<ProductSla>(`/api/products/${productId.value}/sla`)),
  { watch: [productId] },
);

const state = computed(() => (baseState.value !== 'ready' ? baseState.value : slaError.value ? 'error' : !sla.value ? 'loading' : 'ready'));
const code = computed(() => baseCode.value ?? (slaError.value ? problemCode(slaError.value) : undefined));

/** Saves through the BFF; when the API takes it, says so and reads the SLA again. A refusal goes back to the form, which says it on the section it names. */
async function save(request: UpdateProductSlaRequest): Promise<SlaSaveOutcome> {
  const product = productId.value;
  if (product === undefined) return { ok: false, code: 'UNKNOWN' };
  const outcome = await saveSla((url, options) => api(url, options as never), product, request);
  if (!outcome.ok) return outcome;
  pushToast({ kind: 'success', message: t('config.toast.slaConfigured') });
  try {
    await refresh();
  } catch {
    // The SLA is saved; what is on screen catches up with the next reading.
  }
  return outcome;
}
useHead({ title: () => t('config.sla.title') });
</script>

<template>
  <ConfigPage
    :title="t('config.sla.title')"
    :description="t('config.sla.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry().then(() => refresh())"
  >
    <SlaPanel
      v-if="productId && sla"
      :product-id="productId"
      :product-name="productName"
      :settings="sla"
      :save="save"
    />
  </ConfigPage>
</template>
