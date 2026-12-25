<script setup lang="ts">
import type { KnowledgeSettings } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemMessageKey } from '../../utils/problem';
import UiNotice from '../ui/UiNotice.vue';
import UiSwitch from '../ui/UiSwitch.vue';

/**
 * ADR-0170 §7, «Certificados con enlace público» (presentational): off by default in every product, and with it on each person still decides about their own. It says the address the links start
 * with, because a link already shared keeps it, and advises to give the installation one for its customers first (§8) where somebody can: not in the hosted service (`selfHosted`).
 */
const props = defineProps<{ productId: string; settings: KnowledgeSettings; selfHosted: boolean; submit: SubmitAction }>();
const { t, te } = useI18n();
const action = useDialogAction(props.submit);

const change = (value: boolean): void => {
  void action.run({ kind: 'dojo.certificates', productId: props.productId, sharesCertificates: value });
};
</script>

<template>
  <section
    class="certificates cfg-card"
    aria-labelledby="public-certificates-title"
    data-part="public-certificates"
  >
    <h2
      id="public-certificates-title"
      class="certificates__title"
    >
      {{ t('dojo.settings.certificates.title') }}
    </h2>
    <UiSwitch
      :model-value="settings.sharesCertificates"
      :label="t('dojo.settings.certificates.label')"
      :hint="t('dojo.settings.certificates.hint')"
      :busy="action.busy.value"
      @update:model-value="change"
    />
    <UiNotice
      v-if="action.error.value"
      tone="error"
      compact
    >
      {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
    </UiNotice>
    <p
      class="certificates__address cfg-muted"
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
  </section>
</template>

<style scoped>
.certificates {
  display: grid;
  gap: var(--space-3);
}

.certificates__title,
.certificates__address {
  margin: 0;
}

.certificates__title {
  font-size: var(--text-lg);
}

.certificates__address {
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}
</style>
