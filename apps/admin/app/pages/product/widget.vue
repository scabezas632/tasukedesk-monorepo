<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ProductWidgetAppearance, WidgetAppearanceOptions } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import WidgetAppearancePanel from '../../components/config/WidgetAppearancePanel.vue';
import { problemCode } from '../../utils/problem';
import { latestWidgetRetry } from '../../utils/widget-appearance';

/**
 * ADR-0107 §17, §21, §22: the product «Widget» page (Producto › Canales). It reads the product's view (its own options, the organization's and the result) and
 * hands the panel the calls to the BFF: the save of the options and the change of a logo, each answering the new view. The API decides who may do either.
 */
const { t } = useI18n();
const api = useApi();
const { productId, productName, state: baseState, code: baseCode, retry } = useConfigScreen();
const route = (): string => `/api/products/${productId.value ?? ''}/widget-appearance`;
const appearance = useAsyncData(
  () => `widget-appearance-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<ProductWidgetAppearance>(route())),
  { watch: [productId] },
);

/** A retry of the workspace that rejected: the page stays in its error state until a later retry answers. */
const retryFailure = ref<unknown>();
const failed = computed(() => retryFailure.value ?? appearance.error.value);
const state = computed(() => (baseState.value !== 'ready' ? baseState.value : failed.value ? 'error' : !appearance.data.value ? 'loading' : 'ready'));
const code = computed(() => baseCode.value ?? (failed.value ? problemCode(failed.value) : undefined));

/** «Reintentar» reads the workspace and the view again; a rejection of the workspace shows as the error state. The latest retry wins. */
const retries = latestWidgetRetry(retry, appearance.refresh, (failure) => (retryFailure.value = failure));
const retryAll = retries.run;
/**
 * A workspace that answered by another read drops a settled failed retry, so its error does not stick. It watches the reads themselves, not the screen state: a
 * retry can fail while that state stays `ready`, and every read that answers goes through `pending` to `success`. The workspace has answered once no read is
 * pending or failing and one of them succeeded, so a read never run (`idle`) does not hold a stale error. Synchronous, so no read is missed between flushes.
 */
const { me, products } = useWorkspace();
const workspaceAnswered = computed(() => {
  const statuses = [me.status.value, products.status.value];
  return statuses.every((status) => status !== 'pending' && status !== 'error') && statuses.includes('success');
});
watch(
  workspaceAnswered,
  (answered) => {
    if (answered) retries.forget();
  },
  { flush: 'sync' },
);

const save = (body: WidgetAppearanceOptions): Promise<ProductWidgetAppearance> => api<ProductWidgetAppearance>(route(), { method: 'PUT', body });
function uploadLogo(theme: 'light' | 'dark', file: File): Promise<ProductWidgetAppearance> {
  const form = new FormData();
  form.append('file', file, file.name);
  return api<ProductWidgetAppearance>(`${route()}/logos/${theme}`, { method: 'PUT', body: form });
}
const removeLogo = (theme: 'light' | 'dark'): Promise<ProductWidgetAppearance> => api<ProductWidgetAppearance>(`${route()}/logos/${theme}`, { method: 'DELETE' });
/** The BFF serves the logo uncached at one address per theme; the ref in the query makes a new logo a new image for the browser. */
const logoUrl = (theme: 'light' | 'dark', ref: string): string => `${route()}/logos/${theme}?v=${encodeURIComponent(ref)}`;
useHead({ title: () => t('config.widget.title') });
</script>

<template>
  <ConfigPage
    section="channels"
    :title="t('config.widget.title')"
    :description="t('config.widget.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retryAll"
  >
    <WidgetAppearancePanel
      v-if="appearance.data.value"
      :key="productId"
      :subject="`product:${productId ?? ''}`"
      :product-name="productName"
      :view="appearance.data.value"
      :logo-url="logoUrl"
      :save="save"
      :upload-logo="uploadLogo"
      :remove-logo="removeLogo"
    />
  </ConfigPage>
</template>
