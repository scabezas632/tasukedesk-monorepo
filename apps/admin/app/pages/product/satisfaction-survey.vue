<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import SatisfactionSurveyPanel from '../../components/config/SatisfactionSurveyPanel.vue';
import type { SatisfactionSurveySettings } from '@tasuke/sdk';
import type { ConfigAction } from '../../utils/config-actions';

const { t } = useI18n();
const api = useApi();
const { productId } = useWorkspace();
const { data: settings, error: settingsError, refresh: refreshSettings } = useAsyncData(
  () => `satisfaction-survey-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<SatisfactionSurveySettings>(`/api/products/${productId.value}/satisfaction-survey`)),
  { watch: [productId] },
);
const { productName, state: baseState, code: baseCode, retry, submit: send } = useConfigScreen({ alsoRefresh: refreshSettings });

const failed = computed(() => settingsError.value);
const state = computed(() => (baseState.value !== 'ready' ? baseState.value : failed.value ? 'error' : !settings.value ? 'loading' : 'ready'));
const code = computed(() => baseCode.value ?? (failed.value ? problemCode(failed.value) : undefined));
const submit = (action: ConfigAction) => send(action);
useHead({ title: () => t('config.satisfactionSurvey.title') });
</script>

<template>
  <ConfigPage
    group="channels"
    :title="t('config.satisfactionSurvey.title')"
    :description="t('config.satisfactionSurvey.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry().then(() => refreshSettings())"
  >
    <SatisfactionSurveyPanel
      v-if="productId && settings"
      :product-id="productId"
      :product-name="productName"
      :settings="settings"
      :submit="submit"
    />
  </ConfigPage>
</template>
