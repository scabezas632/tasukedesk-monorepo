<script setup lang="ts">
import { computed } from 'vue';
import type { ProductGroupWidgetAppearance, WidgetAppearanceOptions } from '@tasuke/sdk';
import GroupWidgetAppearance from '../../../../components/platform/ProductGroupWidgetAppearance.vue';
import { useProductGroup } from '../../../../components/platform/product-group-context';
import { problemCode } from '../../../../utils/problem';

/**
 * «Apariencia del widget», a tab of a group's page (ADR-0116 §5): the group's own options and logos over the organization's, with its own «Guardar cambios». It is read only on this
 * tab, and a failed read is said in its section, with its retry; the header and the other tabs stay usable.
 */
const api = useApi();
const { group, address } = useProductGroup();

const appearance = useAsyncData(
  () => `product-group-appearance-${group.value.id}`,
  () => api<ProductGroupWidgetAppearance>(address('/widget-appearance')),
  { watch: [() => group.value.id] },
);
const error = computed(() => (appearance.error.value === undefined || appearance.error.value === null ? undefined : problemCode(appearance.error.value)));

const save = (body: WidgetAppearanceOptions): Promise<ProductGroupWidgetAppearance> => api<ProductGroupWidgetAppearance>(address('/widget-appearance'), { method: 'PUT', body });
// ADR-0116 §5: the group's own logos, one per theme, as a product's.
function uploadLogo(theme: 'light' | 'dark', file: File): Promise<ProductGroupWidgetAppearance> {
  const form = new FormData();
  form.append('file', file, file.name);
  return api<ProductGroupWidgetAppearance>(address(`/widget-appearance/logos/${theme}`), { method: 'PUT', body: form });
}
const removeLogo = (theme: 'light' | 'dark'): Promise<ProductGroupWidgetAppearance> => api<ProductGroupWidgetAppearance>(address(`/widget-appearance/logos/${theme}`), { method: 'DELETE' });
/** The logo the group's widget shows (its own or the organization's), served uncached by the BFF; the ref in the query makes a new logo a new image for the browser. */
const logoUrl = (theme: 'light' | 'dark', ref: string): string => `${address(`/widget-appearance/logos/${theme}`)}?v=${encodeURIComponent(ref)}`;
</script>

<template>
  <GroupWidgetAppearance
    :group-id="group.id"
    :group-name="group.name"
    :view="appearance.data.value"
    :error="error"
    :retry="appearance.refresh"
    :save="save"
    :upload-logo="uploadLogo"
    :remove-logo="removeLogo"
    :logo-url="logoUrl"
  />
</template>
