<script setup lang="ts">
import { computed } from 'vue';
import type { KnowledgeSettings } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import AcademySettings from '../../components/dojo/AcademySettings.vue';
import ArticleSuggestionsSetting from '../../components/dojo/ArticleSuggestionsSetting.vue';
import CompanyProgressSetting from '../../components/dojo/CompanyProgressSetting.vue';
import PublicCertificatesSetting from '../../components/dojo/PublicCertificatesSetting.vue';
import { articleAccessAllows } from '../../utils/article-access';
import { problemCode } from '../../utils/problem';

/** ADR-0170 §4, §7, §8, §10: what the administrator of the product in use decides of its academy. Nobody else has it in the menu; at its address the page says whose it is and reads nothing. */
const { t } = useI18n();
useHead({ title: () => t('dojo.settings.title') });

const api = useApi();
const { me, selfHosted } = useWorkspace();
const { catalog, product, productId } = useDojo();
const administers = computed(() => articleAccessAllows(product.value?.access, 'ADMIN'));
const settings = useAsyncData(
  () => `dojo-settings-${productId.value ?? ''}`,
  async (): Promise<KnowledgeSettings | null> =>
    productId.value === undefined || !administers.value ? null : api<KnowledgeSettings>(`/api/knowledge/products/${encodeURIComponent(productId.value)}/settings`),
  { watch: [productId, administers] },
);
const submit = useConfigSubmit(async () => {
  const saved = productId.value;
  await settings.refresh();
  const [listed, academyName] = [catalog.data.value, settings.data.value?.academyName];
  if (saved !== productId.value || academyName === undefined || listed === undefined || listed === null) return;
  // The products are read once, and what gives a certificate asks them for the name of the academy: it is the one just saved.
  catalog.data.value = { ...listed, items: listed.items.map((item) => (item.id === saved ? { ...item, academyName } : item)) };
});

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? settings.error.value);
const state = computed(() => {
  if (failure.value !== undefined && failure.value !== null) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  if (product.value === undefined) return 'noProduct';
  if (!administers.value) return 'forbidden';
  return settings.data.value === undefined || settings.data.value === null ? 'loading' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), settings.refresh()]);
</script>

<template>
  <ConfigPage
    :title="t('dojo.settings.title')"
    :description="t('dojo.settings.description')"
    :product-name="product?.name ?? ''"
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <div
      v-if="product && settings.data.value"
      :key="product.id"
      class="settings"
    >
      <ArticleSuggestionsSetting
        :product-id="product.id"
        :product-name="product.name"
        :settings="settings.data.value"
        :submit="submit"
      />
      <AcademySettings
        :product-id="product.id"
        :product-name="product.name"
        :settings="settings.data.value"
        :submit="submit"
      />
      <PublicCertificatesSetting
        :product-id="product.id"
        :settings="settings.data.value"
        :self-hosted="selfHosted"
        :submit="submit"
      />
      <CompanyProgressSetting
        :product-id="product.id"
        :product-name="product.name"
        :settings="settings.data.value"
        :submit="submit"
      />
    </div>
  </ConfigPage>
</template>

<style scoped>
.settings {
  display: grid;
  gap: var(--space-4);
}
</style>
