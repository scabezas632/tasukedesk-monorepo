<script setup lang="ts">
import type { KnowledgeSettings } from '@tasuke/sdk';
import type { SubmitAction } from '../../composables/useDialogAction';
import SwitchSetting from './SwitchSetting.vue';

/**
 * ADR-0170 §10, «Las empresas ven el avance de su gente» (presentational): off by default in every product. With it on, it is seen by whoever the product marks in its token (ADR-0023), which
 * is said here, because nobody sees anything until it does.
 */
defineProps<{ productId: string; productName: string; settings: KnowledgeSettings; submit: SubmitAction }>();
const { t } = useI18n();
</script>

<template>
  <SwitchSetting
    name="company-progress"
    :title="t('dojo.settings.companies.title')"
    :label="t('dojo.settings.companies.label')"
    :hint="t('dojo.settings.companies.hint')"
    :on="settings.showsCompanyProgress"
    :change="(showsCompanyProgress) => ({ kind: 'dojo.companies', productId, showsCompanyProgress })"
    :submit="submit"
  >
    <p
      class="who cfg-muted"
      data-part="company-progress-who"
    >
      {{ t('dojo.settings.companies.who', { product: productName, claim: 'companyScope' }) }}
    </p>
  </SwitchSetting>
</template>

<style scoped>
.who {
  margin: 0;
  font-size: var(--text-sm);
}
</style>
