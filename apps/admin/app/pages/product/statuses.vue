<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import StatusesPanel from '../../components/config/StatusesPanel.vue';

const { t } = useI18n();
const { productId, productName, directory, state, code, retry, submit } = useConfigScreen();
useHead({ title: () => t('config.statuses.title') });
</script>

<template>
  <ConfigPage
    section="tickets"
    :title="t('config.statuses.title')"
    :description="t('config.statuses.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry"
  >
    <StatusesPanel
      v-if="productId"
      :product-id="productId"
      :statuses="directory.statuses"
      :default-new-status-id="directory.defaultNewStatusId"
      :submit="submit"
    />
  </ConfigPage>
</template>
