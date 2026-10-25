<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ZendeskImportRun } from '@tasuke/sdk';
import { isRunActive } from '../../utils/zendesk-import';
import type { RunKind } from '../../utils/zendesk-import';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import ZendeskRunProgress from './ZendeskRunProgress.vue';

/**
 * ADR-0079 §4–§6, «Vista previa», «Importar» and «Corte» (presentational): what the step does, the start of its run with the advanced «incluir cerrados» (off by default), and the
 * progress of the run of this step, which keeps running on the server whatever the page does. The cutover explains the mail routing first and waits for a complete import, whose
 * cursor it resumes from. Only one run is active per organization: while one is, nothing starts. A preview or a first import may start from a creation date («Importar tickets
 * creados desde», the local midnight of the chosen day); the cutover offers none, since it keeps the cutoff of the import it resumes.
 */
const props = withDefaults(defineProps<{ kind: RunKind; run: ZendeskImportRun | null; resumedFromRunId: string | null; otherActive: boolean; canStart: boolean; busy?: boolean }>(), { busy: false });
const emit = defineEmits<{ start: [options: { includeClosed: boolean; createdSince?: string }]; cancel: [] }>();
const { t } = useI18n();

const includeClosed = ref(false);
const createdSinceDay = ref('');
const pad = (value: number): string => String(value).padStart(2, '0');
const localDay = (at: Date): string => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
/**
 * Today in the browser's time zone: a cutoff in the future is refused by the API, so the picker stops there. Read again whenever the field gets the focus,
 * so a page left open past midnight offers the new day.
 */
const today = ref(localDay(new Date()));
const refreshToday = (): void => {
  today.value = localDay(new Date());
};
/** The chosen day as the instant its local midnight is, or undefined when none (or the field holds no date). */
function createdSinceOf(day: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const midnight = new Date(`${day}T00:00:00`);
  return Number.isNaN(midnight.getTime()) ? undefined : midnight.toISOString();
}
function start(): void {
  const createdSince = props.kind === 'cutover' ? undefined : createdSinceOf(createdSinceDay.value);
  emit('start', { includeClosed: includeClosed.value, ...(createdSince === undefined ? {} : { createdSince }) });
}
const active = computed(() => isRunActive(props.run));
const blockedReason = computed(() => {
  if (props.otherActive) return t('zendeskImport.run.busy');
  if (!props.canStart) return t('zendeskImport.run.cutover.needsImport');
  return undefined;
});
</script>

<template>
  <ConfigCard
    :title="t(`zendeskImport.run.${kind}.title`)"
    :purpose="t(`zendeskImport.run.${kind}.purpose`)"
    :data-part="`zendesk-run-${kind}`"
  >
    <section
      v-if="kind === 'cutover'"
      class="zd-run__routing"
      data-part="zendesk-routing"
    >
      <h3>{{ t('zendeskImport.run.cutover.routing.title') }}</h3>
      <ul>
        <li>{{ t('zendeskImport.run.cutover.routing.customDomain') }}</li>
        <li>{{ t('zendeskImport.run.cutover.routing.hosted') }}</li>
      </ul>
      <p>{{ t('zendeskImport.run.cutover.routing.then') }}</p>
    </section>

    <div
      v-if="!active"
      class="zd-run__start"
    >
      <UiInput
        v-if="kind !== 'cutover'"
        v-model="createdSinceDay"
        type="date"
        data-part="zendesk-created-since"
        :label="t('zendeskImport.run.createdSince.label')"
        :hint="t('zendeskImport.run.createdSince.hint')"
        :control-attrs="{ max: today }"
        @focusin="refreshToday"
      />
      <details class="zd-run__advanced">
        <summary>{{ t('zendeskImport.run.advanced') }}</summary>
        <UiCheckbox
          v-model="includeClosed"
          data-part="zendesk-include-closed"
          :label="t('zendeskImport.run.includeClosed')"
        />
        <p class="zd-run__hint">
          {{ t('zendeskImport.run.includeClosedHint') }}
        </p>
      </details>
      <div>
        <UiButton
          data-part="zendesk-start"
          :busy="busy"
          :blocked="blockedReason !== undefined"
          :blocked-reason="blockedReason"
          @click="start"
        >
          {{ t(`zendeskImport.run.${kind}.start`) }}
        </UiButton>
      </div>
    </div>

    <p
      v-if="resumedFromRunId !== null && run !== null"
      class="zd-run__hint"
      data-part="run-resumed"
    >
      {{ t('zendeskImport.run.resumed', { run: resumedFromRunId }) }}
    </p>
    <ZendeskRunProgress
      v-if="run !== null"
      :run="run"
      @cancel="emit('cancel')"
    />
    <p
      v-else
      class="zd-run__hint"
    >
      {{ t('zendeskImport.run.none') }}
    </p>
  </ConfigCard>
</template>

<style scoped>
.zd-run__routing {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}

.zd-run__routing h3 {
  font-size: var(--text-md);
}

.zd-run__routing ul {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-inline-start: var(--space-4);
}

.zd-run__start {
  display: grid;
  gap: var(--space-3);
}

.zd-run__advanced summary {
  cursor: pointer;
  min-height: var(--tap);
  display: flex;
  align-items: center;
  font-weight: 600;
}

.zd-run__hint {
  color: var(--color-ink-muted);
}
</style>
