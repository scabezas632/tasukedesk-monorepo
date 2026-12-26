<script setup lang="ts">
import { computed } from 'vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import ServiceComponentsPanel from '../../components/shirase/ServiceComponentsPanel.vue';
import { useServiceCatalog } from '../../composables/useServiceCatalog';
import { problemCode } from '../../utils/problem';

/** ADR-0173 §3: Shirase › «Componentes». It reads no product: the widgets come with the catalog, and a Publicador has none. */
const { t } = useI18n();
useHead({ title: () => t('shirase.components.title') });
const { me, agent } = useWorkspace();
const catalog = useServiceCatalog();

const failure = computed<unknown>(() => (catalog.data.value ? undefined : (catalog.error.value ?? me.error.value)));
const state = computed(() => {
  if (failure.value !== undefined && failure.value !== null) return 'error';
  return catalog.data.value && agent.value ? 'ready' : 'loading';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh()]);
</script>

<template>
  <ConfigPage
    :title="t('shirase.components.title')"
    :description="t('shirase.components.description')"
    product-name=""
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <ServiceComponentsPanel
      v-if="catalog.data.value"
      :catalog="catalog.data.value"
      :administers="agent?.platformAdmin === true"
      :submit="catalog.submit"
    />
  </ConfigPage>
</template>
