<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import TagsPanel from '../../components/config/TagsPanel.vue';

const { t } = useI18n();
const { productId, productName, directory, state, code, retry, submit } = useConfigScreen();
useHead({ title: () => t('config.tags.title') });
</script>

<template>
  <ConfigPage
    section="tickets"
    :title="t('config.tags.title')"
    :description="t('config.tags.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry"
  >
    <TagsPanel
      v-if="productId"
      :product-id="productId"
      :tags="directory.tags ?? []"
      :submit="submit"
    />
  </ConfigPage>
</template>
