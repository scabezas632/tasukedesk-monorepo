<script setup lang="ts">
import { computed, ref } from 'vue';
import { formatDate, formatDateTime } from '../../utils/format';
import { startsLate, whoWords } from '../../utils/privacy-requests';
import type { ErasureRun, SubmitPrivacy } from '../../utils/privacy-requests';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';

/** ADR-0191 §4: an erasure from the moment it is confirmed: the hour it starts, until when it may be cancelled, how each part goes and what is left of one that failed. */
const props = defineProps<{ run: ErasureRun; now: number; closed: boolean; act: SubmitPrivacy }>();
const emit = defineEmits<{ cancel: [] }>();
const { t, locale } = useI18n();

const MARKS: Readonly<Record<ErasureRun['steps'][number]['state'], IconName>> = { DONE: 'check', PENDING: 'clock', FAILED: 'triangle-alert' };
const waiting = computed(() => props.run.startedAt === null);
const late = computed(() => startsLate(props.run, props.now));
const stopped = computed(() => props.run.finishedAt === null && props.run.steps.some(({ state }) => state === 'FAILED'));
const counts = computed(() => {
  const { counts: reached } = props.run;
  if (reached === null) return undefined;
  return t('privacy.run.counts', {
    tickets: t('privacy.run.countTickets', { count: reached.tickets }, reached.tickets),
    inCopy: t('privacy.run.countInCopy', { count: reached.inCopy }, reached.inCopy),
    texts: t('privacy.run.countTexts', { count: reached.texts }, reached.texts),
  });
});
const retrying = ref(false);
async function retry(): Promise<void> {
  if (retrying.value) return;
  retrying.value = true;
  await props.act({ kind: 'retry' });
  retrying.value = false;
}
</script>

<template>
  <ConfigCard
    :title="t('privacy.run.title')"
    :purpose="t(waiting ? 'privacy.run.waitingPurpose' : 'privacy.run.startedPurpose', { who: whoWords(run.confirmedBy, t), date: formatDateTime(run.confirmedAt, locale) })"
    data-part="run"
  >
    <UiNotice
      v-if="late"
      tone="error"
    >
      {{ t('privacy.run.late', { date: formatDateTime(run.startsAt, locale) }) }}
    </UiNotice>
    <p
      v-else-if="waiting"
      class="cfg-strong"
    >
      {{ t('privacy.run.startsAt', { date: formatDateTime(run.startsAt, locale) }) }}
    </p>
    <UiNotice
      v-if="stopped"
      tone="error"
      :title="t('privacy.run.stopped')"
    >
      {{ t('privacy.run.stoppedText') }}
    </UiNotice>
    <template v-if="!waiting">
      <div class="words">
        <p
          v-if="run.finishedAt"
          class="cfg-strong"
        >
          {{ t('privacy.run.finished', { date: formatDate(run.finishedAt, locale) }) }}
        </p>
        <p v-if="counts">
          {{ counts }}
        </p>
      </div>
      <ul class="steps">
        <li
          v-for="step in run.steps"
          :key="step.context"
          class="steps__one"
          data-part="run-step"
          :data-state="step.state"
        >
          <UiIcon
            :name="MARKS[step.state]"
            :size="18"
          />
          <span class="steps__name">{{ t(`privacy.run.steps.${step.context}`) }}</span>
          <span class="steps__state">{{ t(`privacy.run.states.${step.state}`) }}<template v-if="step.state === 'FAILED' && step.remaining">. {{ t('privacy.run.remaining', { count: step.remaining }, step.remaining) }}</template></span>
        </li>
      </ul>
    </template>
    <div
      v-if="!closed && (waiting || stopped)"
      class="cfg-card__foot"
    >
      <UiButton
        v-if="late || stopped"
        variant="secondary"
        data-part="retry-erasure"
        :busy="retrying"
        @click="retry"
      >
        {{ t('privacy.run.retry') }}
      </UiButton>
      <UiButton
        v-if="waiting"
        variant="secondary"
        data-part="cancel-erasure"
        @click="emit('cancel')"
      >
        {{ t('privacy.run.cancel') }}
      </UiButton>
    </div>
  </ConfigCard>
</template>

<style scoped>
.words {
  display: grid;
  gap: var(--space-1);
}

p {
  margin: 0;
}

.steps {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.steps__one {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  padding: var(--space-2) 0;
  color: var(--color-ink-muted);
}

.steps__one + .steps__one {
  border-top: 1px solid var(--color-line);
}

.steps__name {
  flex: 1 1 12rem;
  color: var(--color-ink);
}

.steps__one[data-state='DONE'] {
  color: var(--color-success-ink);
}

.steps__one[data-state='FAILED'] {
  font-weight: 600;
  color: var(--color-error-line);
}
</style>
