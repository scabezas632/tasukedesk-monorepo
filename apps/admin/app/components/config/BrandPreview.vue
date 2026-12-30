<script setup lang="ts">
import { computed } from 'vue';
import type { ResolvedPublicPages, ResolvedWidgetAppearance } from '@tasuke/sdk';
import { DEFAULT_PUBLIC_PAGES } from '@tasuke/sdk';
import { BRAND_SURFACES } from '../../utils/widget-appearance';
import type { BrandSurface, WidgetView } from '../../utils/widget-appearance';
import UiSelect from '../ui/UiSelect.vue';
import AcademyCoverPreview from './AcademyCoverPreview.vue';
import PublicPagePreview from './PublicPagePreview.vue';
import WidgetPreview from './WidgetPreview.vue';

/** ADR-0163 §4: what wears the brand, one surface at a time: the widget, the satisfaction survey, the form of the missing fields and the cover of the academy, with the unsaved changes. */
const props = defineProps<{ appearance: ResolvedWidgetAppearance; theme: 'light' | 'dark'; logoUrl: string | null; productName: string }>();
const { t, locale } = useI18n();
/** The pages in this brand and in nothing else: their own options are on «Páginas públicas». */
const pages = computed((): ResolvedPublicPages => ({ ...DEFAULT_PUBLIC_PAGES, colors: props.appearance.colors, radius: props.appearance.radius, logo: props.appearance.logo }));
const surface = defineModel<BrandSurface>('surface', { default: 'widget' });
/** The screen of the widget, kept while another surface shows. */
const widgetView = defineModel<WidgetView>('widgetView', { default: 'home' });
const options = computed(() => BRAND_SURFACES.map((value) => ({ value, label: t(`config.brand.preview.surface.${value}`) })));
const select = (value: string): void => {
  surface.value = BRAND_SURFACES.find((known) => known === value) ?? 'widget';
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
      v-model:view="widgetView"
      :appearance="appearance"
      :theme="theme"
      :logo-url="logoUrl"
      :product-name="productName"
    />
    <AcademyCoverPreview
      v-else-if="surface === 'academy'"
      :appearance="appearance"
      :theme="theme"
      :product-name="productName"
    />
    <PublicPagePreview
      v-else
      :page="surface"
      :language="locale === 'en' ? 'en' : 'es'"
      :appearance="pages"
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
