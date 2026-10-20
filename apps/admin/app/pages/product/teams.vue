<script setup lang="ts">
import { computed } from 'vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import ProductNamePanel from '../../components/config/ProductNamePanel.vue';
import TeamsPanel from '../../components/config/TeamsPanel.vue';

const { t } = useI18n();
// The products of the workspace are read again after a change too: a renamed product shows its new name in the selector and every screen title.
const { products, productList } = useWorkspace();
const { productId, productName, directory, state, code, retry, submit } = useConfigScreen({ alsoRefresh: () => products.refresh() });
const prefix = computed(() => productList.value.find((product) => product.id === productId.value)?.prefix);
useHead({ title: () => t('config.teams.title') });
</script>

<template>
  <ConfigPage
    group="people"
    :title="t('config.teams.title')"
    :description="t('config.teams.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry"
  >
    <ProductNamePanel
      v-if="productId"
      :product-id="productId"
      :product-name="productName"
      :prefix="prefix"
      :submit="submit"
    />
    <TeamsPanel
      v-if="productId"
      :product-id="productId"
      :teams="directory.teams"
      :agents="directory.agents"
      :submit="submit"
    />
  </ConfigPage>
</template>
