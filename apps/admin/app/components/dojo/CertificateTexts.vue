<script setup lang="ts">
import { computed } from 'vue';
import { DEFAULT_CERTIFICATE_TITLES } from '../../utils/certificate-design';
import type { CertificateDraft, CertificateField, CertificateLanguage } from '../../utils/certificate-design';
import ConfigCard from '../config/ConfigCard.vue';
import UiInput from '../ui/UiInput.vue';
import UiTabs from '../ui/UiTabs.vue';

/** ADR-0170 §7, «Textos» (presentational): the title of the sheet, one per language behind tabs, and apart from them who signs, one for both. Nothing is cut as it is typed: a passed limit is said. */
defineProps<{ draft: CertificateDraft; language: CertificateLanguage; errors: Partial<Record<CertificateField, string>> }>();
const emit = defineEmits<{ change: [changes: Partial<CertificateDraft>]; 'update:language': [language: CertificateLanguage] }>();
const { t } = useI18n();

const tabs = computed(() => (['es', 'en'] as const).map((id) => ({ id, label: t(`dojo.certificateDesign.texts.${id}`) })));
</script>

<template>
  <ConfigCard
    :title="t('dojo.certificateDesign.texts.title')"
    :purpose="t('dojo.certificateDesign.texts.purpose')"
  >
    <UiTabs
      :tabs="tabs"
      :label="t('dojo.certificateDesign.texts.languages')"
      :model-value="language"
      @update:model-value="emit('update:language', $event === 'en' ? 'en' : 'es')"
    />
    <UiInput
      :key="language"
      data-part="certificate-title"
      :label="t('dojo.certificateDesign.texts.heading')"
      :hint="t('dojo.certificateDesign.texts.headingHint', { default: DEFAULT_CERTIFICATE_TITLES[language] })"
      :error="errors[`title.${language}`]"
      :model-value="draft.title[language]"
      :control-attrs="{ lang: language }"
      @update:model-value="emit('change', { title: { ...draft.title, [language]: $event } })"
    />
    <fieldset class="signature">
      <legend>{{ t('dojo.certificateDesign.texts.signature') }}</legend>
      <div class="signature__fields">
        <UiInput
          data-part="certificate-name"
          :label="t('dojo.certificateDesign.texts.name')"
          :error="errors['signature.name']"
          :model-value="draft.name"
          @update:model-value="emit('change', { name: $event })"
        />
        <UiInput
          data-part="certificate-role"
          :label="t('dojo.certificateDesign.texts.role')"
          :error="errors['signature.role']"
          :model-value="draft.role"
          @update:model-value="emit('change', { role: $event })"
        />
      </div>
      <p class="cfg-muted signature__hint">
        {{ t('dojo.certificateDesign.texts.signatureHint') }}
      </p>
    </fieldset>
  </ConfigCard>
</template>

<style scoped>
.signature {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.signature legend {
  padding: 0;
  margin-bottom: var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
}

.signature__fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(12rem, 100%), 1fr));
  align-items: start;
  gap: var(--space-3);
}

.signature__hint {
  font-size: var(--text-sm);
}
</style>
