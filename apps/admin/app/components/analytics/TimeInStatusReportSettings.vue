<script setup lang="ts">
import { computed } from 'vue';
import type { UpdateTimeInStatusReportSettingsRequest } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemMessageKey } from '../../utils/problem';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

type Role = UpdateTimeInStatusReportSettingsRequest['minimumRole'];

/**
 * ADR-0114 decision 12, «Quién ve el informe» (presentational): the least role in the product that sees the time in status report, a setting of its own apart from the CSAT one. Only the
 * PRODUCT_ADMIN sees the control (`canChange`; the API refuses anyone else all the same). `minimumRole` is what is saved: the select shows it and a change is sent through `submit` and read
 * again by the screen, so a refusal leaves the saved role showing and says why under it.
 */
const props = defineProps<{ productId: string; minimumRole: Role; canChange: boolean; submit: SubmitAction }>();
const { t, te } = useI18n();
const action = useDialogAction(props.submit);

const options = computed(() => (['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const).map((value) => ({ value, label: t(`config.timeInStatusReport.${value}`) })));
const change = (value: string): void => {
  void action.run({ kind: 'timeInStatusReport.configure', productId: props.productId, minimumRole: value as Role });
};
</script>

<template>
  <div
    v-if="canChange"
    class="tis-role"
    data-part="time-in-status-minimum-role"
  >
    <UiSelect
      :model-value="minimumRole"
      controlled
      :label="t('config.timeInStatusReport.label')"
      :options="options"
      :disabled="action.busy.value"
      @update:model-value="change"
    />
    <p class="tis-role__hint">
      {{ t('config.timeInStatusReport.hint') }}
    </p>
    <UiNotice
      v-if="action.error.value"
      tone="error"
      compact
      data-part="time-in-status-minimum-role-error"
    >
      {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
    </UiNotice>
  </div>
</template>

<style scoped>
.tis-role {
  display: grid;
  gap: var(--space-2);
  max-width: 28rem;
}
.tis-role__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
