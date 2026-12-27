<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import ServiceComponentsPanel from '../../components/shirase/ServiceComponentsPanel.vue';
import { useKeptPage } from '../../composables/useBulletins';
import { useServiceCatalog } from '../../composables/useServiceCatalog';

/** ADR-0173 §3: Shirase › «Componentes». It reads no product: the widgets come with the catalog, and a Publicador has none. */
const { t } = useI18n();
useHead({ title: () => t('shirase.components.title') });
const { agent } = useWorkspace();
const catalog = useServiceCatalog();
const { state, code, retry } = useKeptPage(catalog);
</script>

<template>
  <ConfigPage
    :title="t('shirase.components.title')"
    :description="t('shirase.components.description')"
    product-name=""
    :state="state"
    :code="code"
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
