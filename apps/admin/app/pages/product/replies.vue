<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import RepliesPanel from '../../components/config/RepliesPanel.vue';
import AcknowledgementPanel from '../../components/config/AcknowledgementPanel.vue';
import type { AcknowledgementSettings, ReplySettings } from '@tasuke/sdk';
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
// The acknowledgement of new e-mail tickets (ADR-0050), under the reply settings: the same screen, the same administrator.
const { data: acknowledgement, error: acknowledgementError, refresh: refreshAcknowledgement } = useAsyncData(
  () => `acknowledgement-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<AcknowledgementSettings>(`/api/products/${productId.value}/acknowledgement`)),
  { watch: [productId] },
);
const refreshAll = (): Promise<unknown> => Promise.all([refreshSettings(), refreshAcknowledgement()]);
const { productName, state: baseState, code: baseCode, retry, submit: send } = useConfigScreen({ alsoRefresh: refreshAll });

const failed = computed(() => settingsError.value ?? acknowledgementError.value);
const state = computed(() => (baseState.value !== 'ready' ? baseState.value : failed.value ? 'error' : !settings.value || !acknowledgement.value ? 'loading' : 'ready'));
const code = computed(() => baseCode.value ?? (failed.value ? problemCode(failed.value) : undefined));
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
    @retry="retry().then(() => refreshAll())"
  >
    <RepliesPanel
      v-if="productId && settings"
      :product-id="productId"
      :product-name="productName"
      :settings="settings"
      :submit="submit"
    />
    <AcknowledgementPanel
      v-if="productId && acknowledgement"
      :product-id="productId"
      :product-name="productName"
      :settings="acknowledgement"
      :submit="submit"
    />
  </ConfigPage>
</template>
