<script setup lang="ts">
import { computed } from 'vue';
import type { CertificateBrand, CertificateDesign } from '@tasuke/sdk';
import { sheetInksOf } from '../../utils/certificate-design';
import { CERTIFICATE_SAMPLE } from '../../utils/certificate-sample';
import ConfigCard from '../config/ConfigCard.vue';
import UiOptionCards from '../ui/UiOptionCards.vue';
import CertificateThumb from './CertificateThumb.vue';

/**
 * ADR-0170 §7, «Logotipo» (presentational): the logo of the brand of the product, which is changed there and not here, on the ground the chosen header gives it, and the three headers.
 * `managesBrand`: the person administers the product, so the page of its brand is theirs.
 */
const props = defineProps<{ productId: string; productName: string; academyName: string | null; brand: CertificateBrand; header: CertificateDesign['header']; frame: CertificateDesign['frame']; managesBrand: boolean }>();
const emit = defineEmits<{ 'update:header': [header: CertificateDesign['header']] }>();
const { t, locale } = useI18n();

const academy = computed(() => props.academyName ?? CERTIFICATE_SAMPLE[locale.value === 'en' ? 'en' : 'es'].academy);
const headers = computed(() => (['band', 'logo', 'name'] as const).map((value) => ({ value, label: t(`dojo.certificateDesign.header.${value}.label`), hint: t(`dojo.certificateDesign.header.${value}.hint`) })));
</script>

<template>
  <ConfigCard
    :title="t('dojo.certificateDesign.logo.title')"
    :purpose="t('dojo.certificateDesign.logo.purpose', { product: productName })"
    data-part="certificate-logo"
  >
    <div class="logo">
      <div
        class="logo__ground"
        :class="{ 'logo__ground--band': header === 'band' }"
        :style="sheetInksOf(brand, false)"
      >
        <img
          v-if="brand.logo"
          :src="brand.logo"
          :alt="t('dojo.certificateDesign.logo.alt', { product: productName })"
        >
        <span
          v-else
          class="logo__none"
        >
          <span>{{ t('dojo.certificateDesign.logo.none') }}</span>
          <strong>{{ academy }}</strong>
        </span>
      </div>
      <div class="logo__words">
        <p class="cfg-muted">
          {{ t('dojo.certificateDesign.logo.limits') }}
        </p>
        <NuxtLink
          v-if="managesBrand"
          class="logo__change"
          data-part="certificate-brand-link"
          :to="`/product/brand?product=${encodeURIComponent(productId)}`"
        >
          {{ t('dojo.certificateDesign.logo.change') }}
        </NuxtLink>
        <p
          v-else
          class="cfg-muted"
        >
          {{ t('dojo.certificateDesign.logo.who', { product: productName }) }}
        </p>
      </div>
    </div>
    <div class="choices">
      <UiOptionCards
        name="certificate-header"
        :legend="t('dojo.certificateDesign.header.legend')"
        :options="headers"
        :model-value="header"
        @update:model-value="emit('update:header', $event)"
      >
        <template #preview="{ option }">
          <CertificateThumb
            :header="option.value"
            :frame="frame"
            :brand="brand"
          />
        </template>
      </UiOptionCards>
    </div>
  </ConfigCard>
</template>

<style scoped>
.logo {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3) var(--space-4);
}

/* The paper, or the band: the certificate's own colours in both themes. */
.logo__ground {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 14.5rem;
  max-width: 100%;
  height: 5rem;
  padding: var(--space-2);
  overflow: hidden;
  text-align: center;
  color: var(--sheet-soft);
  background: var(--sheet-paper);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.logo__ground--band {
  color: var(--sheet-header-ink);
  background: var(--sheet-header);
}

.logo__ground img {
  max-width: 100%;
  max-height: 4rem;
  object-fit: contain;
}

.logo__none {
  display: grid;
  min-width: 0;
  font-size: var(--text-xs);
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.logo__none strong {
  display: -webkit-box;
  overflow: hidden;
  font-size: var(--text-sm);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.logo__words {
  display: grid;
  flex: 1 1 12rem;
  justify-items: start;
  gap: var(--space-1);
  min-width: 0;
  font-size: var(--text-sm);
}

.logo__change {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  color: var(--color-action-text);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

/* Three in a row where each has room for its words, the drawing over its radio; one under another below that. */
.choices {
  container-type: inline-size;
}

.choices :deep(.option) {
  flex: 1 1 100%;
  gap: var(--space-2);
}

.choices :deep(.options__cards) {
  gap: var(--space-3);
}

.choices :deep(.option__head) {
  align-items: flex-start;
  gap: var(--space-2);
}

.choices :deep(.option__preview) {
  order: -1;
  border: 0;
}

@container (min-width: 26rem) {
  .choices :deep(.option) {
    flex: 1 1 0;
  }
}
</style>
