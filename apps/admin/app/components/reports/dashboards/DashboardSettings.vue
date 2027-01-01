<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue';
import { daysOf, MAX_DAYS, MAX_REPORT_NAME } from '../../../utils/report-draft';
import type { DashboardDraft, DashboardRole } from '../../../utils/report-draft';
import ConfigDialog from '../../config/ConfigDialog.vue';
import UiInput from '../../ui/UiInput.vue';
import UiSelect from '../../ui/UiSelect.vue';

/** What a dashboard is besides its cards (ADR-0192 §1, §4): its name, the days it opens with and who sees it. Nobody shares one with a role above their own. `marked` opens it with what is missing. */
type Settings = Pick<DashboardDraft, 'name' | 'periodDays' | 'minimumRole'>;
const props = defineProps<{ open: boolean; settings: Settings; administers: boolean; marked: boolean }>();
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
const set = (change: Partial<Settings>): void => void (typed.value = { ...typed.value, ...change });
const roles = computed(() => (['VIEWER', 'AGENT', 'SUPERVISOR', ...(props.administers ? (['PRODUCT_ADMIN'] as const) : [])] as const).map((value) => ({ value, label: say(`roles.${value}`) })));
const unnamed = computed(() => typed.value.name.trim() === '');
const badDays = computed(() => daysOf(typed.value.periodDays) === undefined);

function submit(): void {
  tried.value = true;
  if (unnamed.value || badDays.value) return;
  const { name, periodDays, minimumRole } = typed.value;
  emit('apply', { name, periodDays, minimumRole });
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
