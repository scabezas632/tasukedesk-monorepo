<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import SatisfactionSurveyPanel from '../../components/config/SatisfactionSurveyPanel.vue';
import type { SatisfactionSurveySettings } from '@tasuke/sdk';
import type { ConfigAction } from '../../utils/config-actions';
import { satisfactionExclusionChoices } from '../../utils/satisfaction-survey';

const { t } = useI18n();
const api = useApi();
const { productId } = useWorkspace();
const { data: settings, error: settingsError, refresh: refreshSettings } = useAsyncData(
  () => `satisfaction-survey-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<SatisfactionSurveySettings>(`/api/products/${productId.value}/satisfaction-survey`)),
  { watch: [productId] },
);
const { productName, directory, state: baseState, code: baseCode, retry, submit: send } = useConfigScreen({ alsoRefresh: refreshSettings });
// ADR-0086 §11: the exclusion list names companies of the registry and topics of the product, from the directory the panel already reads.
const exclusionChoices = computed(() =>
  satisfactionExclusionChoices(
    directory.value,
    { companyIds: settings.value?.excludedCompanyIds ?? [], topicIds: settings.value?.excludedTopicIds ?? [] },
    { archivedTopic: (name) => t('config.satisfactionSurvey.exclusions.archivedTopic', { name }), unknownCompany: t('config.satisfactionSurvey.exclusions.unknownCompany') },
  ),
);

const failed = computed(() => settingsError.value);
const state = computed(() => (baseState.value !== 'ready' ? baseState.value : failed.value ? 'error' : !settings.value ? 'loading' : 'ready'));
const code = computed(() => baseCode.value ?? (failed.value ? problemCode(failed.value) : undefined));
const submit = (action: ConfigAction) => send(action);
useHead({ title: () => t('config.satisfactionSurvey.title') });
</script>

<template>
  <ConfigPage
    section="satisfaction"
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
      :companies="exclusionChoices.companies"
      :topics="exclusionChoices.topics"
      :submit="submit"
    />
  </ConfigPage>
</template>
