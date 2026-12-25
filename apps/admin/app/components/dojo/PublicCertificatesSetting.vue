<script setup lang="ts">
import type { KnowledgeSettings } from '@tasuke/sdk';
import type { SubmitAction } from '../../composables/useDialogAction';
import UiNotice from '../ui/UiNotice.vue';
import SwitchSetting from './SwitchSetting.vue';

/**
 * ADR-0170 §7, «Certificados con enlace público» (presentational): off by default in every product, and with it on each person still decides about their own. It says the address the links start
 * with, because a link already shared keeps it, and advises to give the installation one for its customers first (§8) where somebody can: not in the hosted service (`selfHosted`).
 */
defineProps<{ productId: string; settings: KnowledgeSettings; selfHosted: boolean; submit: SubmitAction }>();
const { t } = useI18n();
</script>

<template>
  <SwitchSetting
    name="public-certificates"
    :title="t('dojo.settings.certificates.title')"
    :label="t('dojo.settings.certificates.label')"
    :hint="t('dojo.settings.certificates.hint')"
    :on="settings.sharesCertificates"
    :change="(sharesCertificates) => ({ kind: 'dojo.certificates', productId, sharesCertificates })"
    :submit="submit"
  >
    <p
      class="address cfg-muted"
      data-part="certificate-address"
    >
      {{ t('dojo.settings.certificates.address', { url: settings.certificateAddress.url }) }}
    </p>
    <UiNotice
      v-if="selfHosted && !settings.certificateAddress.forCustomers"
      tone="fact"
      silent
      data-part="certificate-address-advice"
    >
      {{ t('dojo.settings.certificates.advice') }}
    </UiNotice>
  </SwitchSetting>
</template>

<style scoped>
.address {
  margin: 0;
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}
</style>
