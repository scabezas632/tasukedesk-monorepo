<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ResolvedWidgetAppearance } from '@tasuke/sdk';
import UiSelect from '../ui/UiSelect.vue';
import PublicPagePreview from './PublicPagePreview.vue';
import WidgetPreview from './WidgetPreview.vue';

/** ADR-0163 §4: what wears the brand, one surface at a time: the widget, the satisfaction survey and the form of the missing fields, with the unsaved changes. */
defineProps<{ appearance: ResolvedWidgetAppearance; theme: 'light' | 'dark'; logoUrl: string | null; productName: string }>();
const { t } = useI18n();
const SURFACES = ['widget', 'survey', 'form'] as const;
type Surface = (typeof SURFACES)[number];
const surface = ref<Surface>('widget');
const options = computed(() => SURFACES.map((value) => ({ value, label: t(`config.brand.preview.surface.${value}`) })));
const select = (value: string): void => {
  surface.value = SURFACES.find((known) => known === value) ?? 'widget';
};
</script>

<template>
  <div class="bprev">
    <UiSelect
      data-part="preview-surface"
      :label="t('config.brand.preview.surfaces')"
      :options="options"
      :model-value="surface"
      @update:model-value="select"
    />
    <WidgetPreview
      v-if="surface === 'widget'"
      :appearance="appearance"
      :theme="theme"
      :logo-url="logoUrl"
      :product-name="productName"
    />
    <PublicPagePreview
      v-else
      :page="surface"
      :appearance="appearance"
      :theme="theme"
      :logo-url="logoUrl"
      :product-name="productName"
    />
  </div>
</template>

<style scoped>
.bprev {
  display: grid;
  gap: var(--space-4);
}
</style>
