<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue';
import { daysOf, MAX_DAYS, MAX_REPORT_NAME } from '../../../utils/report-draft';
import type { DashboardDraft, DashboardRole, ReportableProduct } from '../../../utils/report-draft';
import ConfigDialog from '../../config/ConfigDialog.vue';
import UiInput from '../../ui/UiInput.vue';
import UiSelect from '../../ui/UiSelect.vue';
import ReportChecklist from './ReportChecklist.vue';

/**
 * What a dashboard is besides its cards (ADR-0192 §1, §4): its name, the days it opens with and who sees it. Nobody shares one with a role above their own. `marked` opens it with what is missing. One
 * of several (§8) also says of which `products`, `least` of them or more; the role of who shares it is then the lowest one they have there.
 */
type Settings = Pick<DashboardDraft, 'name' | 'productIds' | 'periodDays' | 'minimumRole'>;
const props = defineProps<{ open: boolean; settings: Settings; administers: boolean; products?: readonly ReportableProduct[] | undefined; least: number; marked: boolean }>();
const emit = defineEmits<{ apply: [settings: Settings]; close: [] }>();
const { t } = useI18n();
const say = (key: string, params: Record<string, unknown> = {}): string => t(`analytics.dashboards.editor.${key}`, params);

const typed = ref<Settings>(props.settings);
const tried = ref(props.marked);
const fields = useTemplateRef<HTMLElement>('fields');
/** It is opened to write, and first of all the name. */
async function begin(): Promise<void> {
  if (!props.open) return;
  typed.value = props.settings;
  tried.value = props.marked;
  await nextTick();
  fields.value?.querySelector('input')?.focus();
}
onMounted(begin);
watch(() => props.open, begin);
const sayOfAll = (key: string, params: Record<string, unknown> = {}): string => t(`analytics.organizationDashboards.editor.${key}`, params);
const administersAll = (productIds: readonly string[]): boolean => (props.products === undefined ? props.administers : productIds.every((id) => props.products?.find((product) => product.id === id)?.administers === true));
const set = (change: Partial<Settings>): void => {
  const next = { ...typed.value, ...change };
  typed.value = next.minimumRole === 'PRODUCT_ADMIN' && !administersAll(next.productIds) ? { ...next, minimumRole: 'SUPERVISOR' } : next;
};
const roles = computed(() =>
  (['VIEWER', 'AGENT', 'SUPERVISOR', ...(administersAll(typed.value.productIds) ? (['PRODUCT_ADMIN'] as const) : [])] as const).map((value) => ({
    value,
    label: value === 'VIEWER' && props.products !== undefined ? sayOfAll('roleOfAll') : say(`roles.${value}`),
  })),
);
const choices = computed(() => (props.products ?? []).map(({ id, name }) => ({ value: id, label: name })));
const zone = computed(() => props.products?.find(({ id }) => id === typed.value.productIds[0])?.name);
const tooFew = computed(() => props.products !== undefined && typed.value.productIds.length < props.least);
const unnamed = computed(() => typed.value.name.trim() === '');
const badDays = computed(() => daysOf(typed.value.periodDays) === undefined);

function submit(): void {
  tried.value = true;
  if (unnamed.value || badDays.value || tooFew.value) return;
  const { name, productIds, periodDays, minimumRole } = typed.value;
  emit('apply', { name, productIds, periodDays, minimumRole });
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="say('settingsTitle')"
    :submit-label="say('apply')"
    @submit="submit"
    @close="emit('close')"
  >
    <div
      v-if="open"
      ref="fields"
      class="settings"
    >
      <UiInput
        :model-value="typed.name"
        :label="say('name')"
        :maxlength="MAX_REPORT_NAME"
        required
        :error="tried && unnamed ? say('nameRequired') : undefined"
        @update:model-value="set({ name: $event })"
      />
      <ReportChecklist
        v-if="products"
        kept
        :name="sayOfAll('products')"
        :choices="choices"
        :model-value="typed.productIds"
        :hint="zone === undefined ? sayOfAll('productsHint') : sayOfAll('productsZone', { product: zone })"
        :error="tried && tooFew ? sayOfAll('productsTooFew') : undefined"
        @update:model-value="set({ productIds: $event })"
      />
      <UiInput
        :model-value="typed.periodDays"
        :label="say('days')"
        :hint="say('daysHint', { max: MAX_DAYS })"
        type="number"
        :control-attrs="{ min: '1', max: String(MAX_DAYS), step: '1' }"
        required
        :error="tried && badDays ? say('daysInvalid', { max: MAX_DAYS }) : undefined"
        @update:model-value="set({ periodDays: $event })"
      />
      <UiSelect
        :model-value="typed.minimumRole"
        :label="say('role')"
        :hint="products === undefined ? undefined : sayOfAll('roleHint')"
        :options="roles"
        @update:model-value="set({ minimumRole: $event as DashboardRole })"
      />
    </div>
  </ConfigDialog>
</template>

<style scoped>
.settings {
  display: grid;
  gap: inherit;
}
</style>
