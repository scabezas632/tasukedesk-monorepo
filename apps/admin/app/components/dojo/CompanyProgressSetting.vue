<script setup lang="ts">
import type { KnowledgeSettings } from '@tasuke/sdk';
import type { SubmitAction } from '../../composables/useDialogAction';
import UiNotice from '../ui/UiNotice.vue';
import SwitchSetting from './SwitchSetting.vue';

/**
 * ADR-0170 §10, «Avance por empresa» (presentational): off by default in every product. With it on, it is seen by whoever the product marks in its token (ADR-0023), which the card says, and its
 * dialog how, because nobody sees anything until it does.
 */
defineProps<{ productId: string; productName: string; settings: KnowledgeSettings; submit: SubmitAction }>();
const { t } = useI18n();
</script>

<template>
  <SwitchSetting
    data-part="company-progress"
    :title="t('dojo.settings.companies.title')"
    :purpose="t('dojo.settings.companies.purpose')"
    :state-on="t('dojo.settings.companies.state.on')"
    :state-off="t('dojo.settings.companies.state.off')"
    :label="t('dojo.settings.companies.label')"
    :hint="t('dojo.settings.companies.hint')"
    :on="settings.showsCompanyProgress"
    :change="(showsCompanyProgress) => ({ kind: 'dojo.companies', productId, showsCompanyProgress })"
    :submit="submit"
  >
    <UiNotice
      tone="fact"
      silent
      data-part="company-progress-who-short"
    >
      {{ t('dojo.settings.companies.whoShort', { product: productName }) }}
    </UiNotice>
    <template #fields>
      <p
        class="who cfg-muted"
        data-part="company-progress-who"
      >
        {{ t('dojo.settings.companies.who', { product: productName, claim: 'companyScope' }) }}
      </p>
    </template>
  </SwitchSetting>
</template>

<style scoped>
.who {
  font-size: var(--text-sm);
}
</style>
