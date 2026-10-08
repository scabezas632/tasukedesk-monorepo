<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import TeamsPanel from '../../components/config/TeamsPanel.vue';

const { t } = useI18n();
const { productId, productName, directory, state, code, retry, submit } = useConfigScreen();
useHead({ title: () => t('config.teams.title') });
</script>

<template>
  <ConfigPage
    :title="t('config.teams.title')"
    :description="t('config.teams.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry"
  >
    <TeamsPanel
      v-if="productId"
      :product-id="productId"
      :teams="directory.teams"
      :agents="directory.agents"
      :submit="submit"
    />
  </ConfigPage>
</template>
