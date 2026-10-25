<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ZendeskImportRun } from '@tasuke/sdk';
import { formatDate, formatDateTime } from '../../utils/format';
import { isRunActive } from '../../utils/zendesk-import';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';

/**
 * ADR-0079 §5, the progress of one run (presentational): its state and phase in words, its counters (what a preview would do, what an import did), where it started, why it
 * failed, and the cancel of an active run after a confirmation. The counters of skipped, rejected and left-out tickets are totals of their reason codes, which the report lists
 * (except the left-out ones of an unmapped brand or created before the run's cutoff, which are only counted); left-out reasons are labelled in words next to their code.
 */
const props = defineProps<{ run: ZendeskImportRun }>();
const emit = defineEmits<{ cancel: [] }>();
const { t, te, locale } = useI18n();

type Counter = 'collected' | 'imported' | 'updated' | 'wouldImport' | 'wouldUpdate' | 'skipped' | 'rejected' | 'leftOut' | 'failed' | 'attachmentsSkipped' | 'sideConversations';
const PREVIEW: readonly Counter[] = ['collected', 'wouldImport', 'wouldUpdate', 'skipped', 'rejected', 'leftOut', 'failed'];
const IMPORT: readonly Counter[] = ['collected', 'imported', 'updated', 'skipped', 'rejected', 'leftOut', 'failed', 'attachmentsSkipped', 'sideConversations'];

const active = computed(() => isRunActive(props.run));
const sum = (counts: Readonly<Record<string, number>>): number => Object.values(counts).reduce((total, count) => total + count, 0);
/** A counter the answer lacks (an older API) reads as zero, never breaking the step. */
const counters = computed(() =>
  (props.run.dryRun ? PREVIEW : IMPORT).map((name) => {
    const value = (props.run.counters as Partial<ZendeskImportRun['counters']> | undefined)?.[name] ?? 0;
    return { name, total: typeof value === 'number' ? value : sum(value), reasons: typeof value === 'number' ? [] : Object.entries(value).filter(([, count]) => count > 0) };
  }),
);
const startPoint = computed(() => {
  const start = props.run.start;
  if (start.kind === 'CURSOR') return t('zendeskImport.run.start.cursor');
  return Date.parse(start.startTime) <= 0 ? t('zendeskImport.run.start.beginning') : t('zendeskImport.run.start.time', { date: formatDate(start.startTime, locale.value) });
});
/** A left-out reason in words, with its code (the report and its filter name it so); a code the panel does not know yet reads as the code alone. */
const reasonLabel = (counter: Counter, reason: string): string => {
  const key = `zendeskImport.run.leftOutReasons.${reason}`;
  return counter === 'leftOut' && te(key) ? `${t(key)} (${reason})` : reason;
};
const failure = computed(() => {
  if (props.run.state !== 'FAILED') return undefined;
  const key = `zendeskImport.run.failure.${props.run.failureReason ?? 'default'}`;
  return t(te(key) ? key : 'zendeskImport.run.failure.default');
});
const confirming = ref(false);
// A confirmation left open never cancels a run that ended meanwhile, nor another run the step now shows.
watch([() => props.run.id, active], ([id, isActive], [previousId]) => {
  if (id !== previousId || !isActive) confirming.value = false;
});
function confirmCancel(): void {
  confirming.value = false;
  emit('cancel');
}
</script>

<template>
  <section
    class="zd-progress"
    data-part="zendesk-progress"
    :aria-busy="active ? 'true' : undefined"
  >
    <p class="zd-progress__head">
      <span
        class="zd-progress__state"
        data-part="run-state"
      >{{ t(`zendeskImport.run.state.${run.state}`) }}</span>
      <span v-if="active">{{ t(`zendeskImport.run.phase.${run.phase}`) }}</span>
    </p>
    <p class="zd-progress__meta">
      {{ startPoint }}<template v-if="run.includeClosed">
        {{ ' ' }}{{ t('zendeskImport.run.includesClosed') }}
      </template>
    </p>
    <p
      v-if="run.createdSince"
      class="zd-progress__meta"
      data-part="run-created-since"
    >
      {{ t('zendeskImport.run.createdSince.shown', { date: formatDate(run.createdSince, locale) }) }}
    </p>
    <p
      v-if="failure"
      class="zd-progress__failure"
      role="alert"
      data-part="run-failure"
    >
      {{ failure }}
    </p>
    <dl class="zd-progress__counters">
      <div
        v-for="counter in counters"
        :key="counter.name"
        class="zd-progress__counter"
        :data-part="`counter-${counter.name}`"
      >
        <dt>{{ t(`zendeskImport.run.counters.${counter.name}`) }}</dt>
        <dd>
          <span class="zd-progress__total">{{ counter.total }}</span>
          <span
            v-if="counter.reasons.length > 0"
            class="zd-progress__reasons"
          >{{ counter.reasons.map(([reason, count]) => `${reasonLabel(counter.name, reason)}: ${count}`).join(' · ') }}</span>
        </dd>
      </div>
    </dl>
    <p class="zd-progress__meta">
      {{ t('zendeskImport.run.lastProgress', { date: formatDateTime(run.lastProgressAt, locale) }) }}
      <template v-if="active">
        {{ ' ' }}{{ t('zendeskImport.run.polling') }}
      </template>
    </p>
    <p
      v-if="active && run.cancelRequested"
      class="zd-progress__note"
      data-part="run-cancelling"
    >
      {{ t('zendeskImport.run.cancelling') }}
    </p>
    <div
      v-else-if="active"
      class="zd-progress__actions"
    >
      <UiButton
        variant="secondary"
        data-part="zendesk-cancel"
        @click="confirming = true"
      >
        {{ t('zendeskImport.run.cancel') }}
      </UiButton>
    </div>
    <UiDialog
      :open="confirming"
      :title="t('zendeskImport.run.confirmCancel.title')"
      @close="confirming = false"
    >
      <p>{{ t('zendeskImport.run.confirmCancel.text') }}</p>
      <template #footer>
        <UiButton
          variant="secondary"
          @click="confirming = false"
        >
          {{ t('zendeskImport.run.confirmCancel.keep') }}
        </UiButton>
        <UiButton
          data-part="zendesk-confirm-cancel"
          @click="confirmCancel"
        >
          {{ t('zendeskImport.run.confirmCancel.submit') }}
        </UiButton>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.zd-progress {
  display: grid;
  gap: var(--space-2);
}

.zd-progress__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: baseline;
}

.zd-progress__state {
  font-size: var(--text-lg);
  font-weight: 700;
}

.zd-progress__meta,
.zd-progress__reasons {
  color: var(--color-ink-muted);
}

.zd-progress__counters {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 11rem), 1fr));
  gap: var(--space-2) var(--space-4);
  margin: 0;
}

.zd-progress__counter dt {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.zd-progress__counter dd {
  display: grid;
  margin: 0;
}

.zd-progress__total {
  font-size: var(--text-lg);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.zd-progress__reasons {
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.zd-progress__failure {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  background: var(--color-error-bg);
  border: 1px dashed var(--color-error-line);
  border-radius: var(--radius-sm);
}

.zd-progress__note {
  padding: var(--space-2) var(--space-3);
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}

.zd-progress__actions {
  display: flex;
  gap: var(--space-2);
}
</style>
