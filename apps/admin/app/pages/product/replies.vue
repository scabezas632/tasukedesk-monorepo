<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import RepliesPanel from '../../components/config/RepliesPanel.vue';
import type { ReplySettings } from '@tasuke/sdk';
import type { ConfigAction } from '../../utils/config-actions';

const { t } = useI18n();
const api = useApi();
const { productId } = useWorkspace();

// The reply settings of the product (ADR-0048 §8): read once the agent is known to administer it, saved through the configuration actions.
const { data: settings, error: settingsError, refresh: refreshSettings } = useAsyncData(
  () => `reply-settings-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<ReplySettings>(`/api/products/${productId.value}/reply-settings`)),
  { watch: [productId] },
);
const { productName, state: baseState, code: baseCode, retry, submit: send } = useConfigScreen({ alsoRefresh: refreshSettings });

const state = computed(() => (baseState.value !== 'ready' ? baseState.value : settingsError.value ? 'error' : settings.value === null || settings.value === undefined ? 'loading' : 'ready'));
const code = computed(() => baseCode.value ?? (settingsError.value ? problemCode(settingsError.value) : undefined));
const submit = (action: ConfigAction) => send(action);
useHead({ title: () => t('config.replies.title') });
</script>

<template>
  <ConfigPage
    :title="t('config.replies.title')"
    :description="t('config.replies.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry().then(() => refreshSettings())"
  >
    <RepliesPanel
      v-if="productId && settings"
      :product-id="productId"
      :product-name="productName"
      :settings="settings"
      :submit="submit"
    />
  </ConfigPage>
</template>
