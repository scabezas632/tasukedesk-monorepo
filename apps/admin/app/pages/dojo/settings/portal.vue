<script setup lang="ts">
import { computed, ref } from 'vue';
import type { AcademyPortal, PreviewGroupAcademyPortalRequest } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../components/config/UnsavedChangesDialog.vue';
import PortalPanel from '../../../components/dojo/portal/PortalPanel.vue';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { portalPath } from '../../../utils/academy-portal';
import { articleAccessAllows } from '../../../utils/article-access';
import { administersProduct } from '../../../utils/navigation';
import { problemCode } from '../../../utils/problem';

/** ADR-0176 §1, §3: the portal of the academy of the product in use, for its administrator. Anybody else is told whose it is, and nothing is read. */
const { t } = useI18n();
useHead({ title: () => t('dojo.portal.title') });

const api = useApi();
const { me, agent, selfHosted } = useWorkspace();
const { catalog, product, productId } = useDojo();
const administers = computed(() => articleAccessAllows(product.value?.access, 'ADMIN'));
const portal = useAsyncData(
  () => `dojo-portal-${productId.value ?? ''}`,
  async () => {
    const read = productId.value;
    return read === undefined || !administers.value ? null : { productId: read, ...(await api<AcademyPortal>(portalPath({ productId: read }))) };
  },
  { watch: [productId, administers] },
);
/** Those of the product in use: what was read of another one is never drawn as this one's. */
const shown = computed(() => (portal.data.value?.productId === productId.value ? portal.data.value : undefined));
const submit = useConfigSubmit(() => portal.refresh());

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? portal.error.value);
const state = computed(() => {
  if (failure.value !== undefined && failure.value !== null) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  if (product.value === undefined) return 'noProduct';
  if (!administers.value) return 'forbidden';
  return shown.value ? 'ready' : 'loading';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), portal.refresh()]);

const draw = (request: PreviewGroupAcademyPortalRequest): Promise<string> => api<string>(`${portalPath({ productId: productId.value ?? '' })}/preview`, { method: 'POST', body: request });
/** A page of Desk, which opens with this product. */
const inDesk = (path: string): string => `${path}?product=${encodeURIComponent(productId.value ?? '')}`;

const dirty = ref(false);
const unsaved = useUnsavedChanges(computed(() => state.value === 'ready' && dirty.value), () => false);
</script>

<template>
  <ConfigPage
    :title="t('dojo.portal.title')"
    :description="t('dojo.portal.description')"
    :breadcrumb="{ label: t('dojo.settings.title'), to: '/dojo/settings' }"
    :product-name="product?.name ?? ''"
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <PortalPanel
      v-if="product && shown"
      :key="product.id"
      :owner="{ productId: product.id }"
      :portal="shown"
      :identity-to="inDesk('/product/identity')"
      name-to="/dojo/settings"
      :look-to="agent !== undefined && administersProduct(agent, product.id) ? inDesk('/product/public-pages') : undefined"
      :self-hosted="selfHosted"
      :draw="draw"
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
