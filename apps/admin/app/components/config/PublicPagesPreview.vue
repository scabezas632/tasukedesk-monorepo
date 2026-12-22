<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ResolvedPublicPages } from '@tasuke/sdk';
import { PUBLIC_PAGE_DEVICES, PUBLIC_PAGE_STATES } from '../../utils/public-page-sample';
import type { PublicPageDevice, PublicPageKind, PublicPageState } from '../../utils/public-page-sample';
import type { PageLanguage } from '../../utils/widget-appearance';
import UiSelect from '../ui/UiSelect.vue';
import UiTabs from '../ui/UiTabs.vue';
import PublicPagePreview from './PublicPagePreview.vue';

/** ADR-0163 §4: the survey and the form with the unsaved changes, one at a time, in each of their states and on a phone or a computer; the texts are in the language being written. */
defineProps<{ appearance: ResolvedPublicPages; theme: 'light' | 'dark'; logoUrl: string | null; productName: string; language: PageLanguage }>();
const { t } = useI18n();
const PAGES = ['survey', 'form'] as const;
const page = ref<PublicPageKind>('survey');
const state = ref<PublicPageState>('open');
const device = ref<PublicPageDevice>('phone');
const states = computed(() => PUBLIC_PAGE_STATES[page.value].map((value) => ({ value, label: t(`config.publicPages.preview.states.${value}`) })));
const devices = computed(() => PUBLIC_PAGE_DEVICES.map((value) => ({ value, label: t(`config.publicPages.preview.devices.${value}`) })));
/** Another page starts as a customer opens it. */
function selectPage(id: string): void {
  page.value = PAGES.find((known) => known === id) ?? 'survey';
  state.value = 'open';
}
const selectState = (value: string): void => {
  state.value = PUBLIC_PAGE_STATES[page.value].find((known) => known === value) ?? 'open';
};
const selectDevice = (value: string): void => {
  device.value = value === 'computer' ? 'computer' : 'phone';
};
</script>

<template>
  <div class="pprev">
    <UiTabs
      data-part="preview-pages"
      :label="t('config.publicPages.preview.pages')"
      :tabs="PAGES.map((id) => ({ id, label: t(`config.publicPages.preview.page.${id}`) }))"
      :model-value="page"
      @update:model-value="selectPage"
    />
    <div class="pprev__choices">
      <UiSelect
        data-part="preview-state"
        :label="t('config.publicPages.preview.state')"
        :options="states"
        :model-value="state"
        @update:model-value="selectState"
      />
      <UiSelect
        data-part="preview-device"
        :label="t('config.publicPages.preview.device')"
        :options="devices"
        :model-value="device"
        @update:model-value="selectDevice"
      />
    </div>
    <PublicPagePreview
      :page="page"
      :state="state"
      :device="device"
      :language="language"
      :appearance="appearance"
      :theme="theme"
      :logo-url="logoUrl"
      :product-name="productName"
    />
  </div>
</template>

<style scoped>
.pprev {
  display: grid;
  gap: var(--space-4);
}

.pprev__choices {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.pprev__choices > * {
  flex: 1 1 9rem;
  min-width: 0;
}
</style>
