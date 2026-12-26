<script setup lang="ts">
import { computed, ref } from 'vue';
import type { KnowledgeSettings } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../components/config/UnsavedChangesDialog.vue';
import CertificateDesignPanel from '../../../components/dojo/CertificateDesignPanel.vue';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { articleAccessAllows } from '../../../utils/article-access';
import { administersProduct } from '../../../utils/navigation';
import { problemCode } from '../../../utils/problem';

/** ADR-0170 §7, §9: how the certificates of the product in use look, for its administrator. Anybody else is told whose it is, and nothing is read. */
const { t } = useI18n();
useHead({ title: () => t('dojo.certificateDesign.title') });

const api = useApi();
const { me, agent } = useWorkspace();
const { catalog, product, productId } = useDojo();
const administers = computed(() => articleAccessAllows(product.value?.access, 'ADMIN'));
const settings = useAsyncData(
  () => `dojo-certificate-${productId.value ?? ''}`,
  async () => {
    const read = productId.value;
    return read === undefined || !administers.value ? null : { productId: read, ...(await api<KnowledgeSettings>(`/api/knowledge/products/${encodeURIComponent(read)}/settings`)) };
  },
  { watch: [productId, administers] },
);
/** Those of the product in use: what was read of another one is never drawn as this one's. */
const shown = computed(() => (settings.data.value?.productId === productId.value ? settings.data.value : undefined));
const submit = useConfigSubmit(() => settings.refresh());

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? settings.error.value);
const state = computed(() => {
  if (failure.value !== undefined && failure.value !== null) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  if (product.value === undefined) return 'noProduct';
  if (!administers.value) return 'forbidden';
  return shown.value ? 'ready' : 'loading';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), settings.refresh()]);

const dirty = ref(false);
const unsaved = useUnsavedChanges(computed(() => state.value === 'ready' && dirty.value), () => false);
</script>

<template>
  <ConfigPage
    :title="t('dojo.certificateDesign.title')"
    :description="t('dojo.certificateDesign.description')"
    :breadcrumb="{ label: t('dojo.settings.title'), to: '/dojo/settings' }"
    :product-name="product?.name ?? ''"
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <CertificateDesignPanel
      v-if="product && shown"
      :key="product.id"
      :product-id="product.id"
      :product-name="product.name"
      :settings="shown"
      :manages-brand="agent !== undefined && administersProduct(agent, product.id)"
      :submit="submit"
      @dirty="dirty = $event"
    />
    <UnsavedChangesDialog
      :open="unsaved.asking.value"
      @stay="unsaved.stay"
      @leave="unsaved.leave"
    />
  </ConfigPage>
</template>
