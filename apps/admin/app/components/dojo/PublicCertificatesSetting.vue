<script setup lang="ts">
import { computed } from 'vue';
import type { KnowledgeSettings } from '@tasuke/sdk';
import type { SubmitAction } from '../../composables/useDialogAction';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import SwitchSetting from './SwitchSetting.vue';

/**
 * ADR-0170 §7, «Certificados con enlace público» (presentational): off by default in every product, and with it on each person still decides about their own. Its dialog says the address the links
 * start with, because a link already shared keeps it. Where somebody can give the installation one for its customers (§8; not in the hosted service, `selfHosted`) and nobody did, the card says
 * so and the dialog advises to do it first.
 */
const props = defineProps<{ productId: string; settings: KnowledgeSettings; selfHosted: boolean; submit: SubmitAction }>();
const { t } = useI18n();
const noAddress = computed(() => props.selfHosted && !props.settings.certificateAddress.forCustomers);
</script>

<template>
  <SwitchSetting
    data-part="public-certificates"
    :title="t('dojo.settings.certificates.title')"
    :purpose="t('dojo.settings.certificates.purpose')"
    :state-on="t('dojo.settings.certificates.state.on')"
    :state-off="t('dojo.settings.certificates.state.off')"
    :label="t('dojo.settings.certificates.label')"
    :hint="t('dojo.settings.certificates.hint')"
    :on="settings.sharesCertificates"
    :change="(sharesCertificates) => ({ kind: 'dojo.certificates', productId, sharesCertificates })"
    :submit="submit"
  >
    <p
      v-if="noAddress"
      class="missing"
      data-part="certificate-no-address"
    >
      <UiIcon
        class="missing__mark"
        name="triangle-alert"
        :size="16"
      />
      {{ t('dojo.settings.certificates.noAddress') }}
    </p>
    <template #beside>
      <NuxtLink
        class="customize"
        to="/dojo/settings/certificate"
      >
        {{ t('dojo.settings.certificates.customize') }}
      </NuxtLink>
    </template>
    <template #fields>
      <p
        class="address cfg-muted"
        data-part="certificate-address"
      >
        {{ t('dojo.settings.certificates.address', { url: settings.certificateAddress.url }) }}
      </p>
      <UiNotice
        v-if="noAddress"
        tone="fact"
        silent
        data-part="certificate-address-advice"
      >
        {{ t('dojo.settings.certificates.advice') }}
      </UiNotice>
    </template>
  </SwitchSetting>
</template>

<style scoped>
.missing {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  font-size: var(--text-sm);
}

.missing__mark {
  flex: none;
  margin-block-start: 0.15em;
  color: var(--color-warning-line);
}

.customize {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  color: var(--color-action-text);
  text-decoration: none;
  text-underline-offset: 0.2em;
}

.customize:hover {
  text-decoration: underline;
}

.address {
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}
</style>
