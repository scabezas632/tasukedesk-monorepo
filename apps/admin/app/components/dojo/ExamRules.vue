<script setup lang="ts">
import { computed, useId } from 'vue';
import { MAX_ATTEMPTS_PER_DAY } from '../../utils/exams';
import type { ExamFaults, ExamForm, ExamSubject } from '../../utils/exams';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import CertificateOption from './CertificateOption.vue';

/** ADR-0170 §6, §7: how an exam is asked: whether the customers are, what it takes to pass, how often it may be tried, in which order it comes and whether passing it gives a certificate. */
const props = defineProps<{ subject: ExamSubject; faults: ExamFaults; needed?: string | undefined; empty: boolean; academyName: string | null }>();
const form = defineModel<ExamForm>({ required: true });
const { t, n } = useI18n();
const id = useId();

const change = (part: Partial<ExamForm>): void => void (form.value = { ...form.value, ...part });
/** What the customers get as it is set here; while it is off it may also be left half written. */
const hint = computed(() => (form.value.enabled ? t(`dojo.exam.notes.on.${props.subject}`) : `${t(`dojo.exam.notes.off.${props.subject}`)} ${t('dojo.exam.enabledHint')}`));
</script>

<template>
  <section
    class="rules"
    :aria-labelledby="`${id}-heading`"
    data-part="exam-rules"
  >
    <h1
      :id="`${id}-heading`"
      tabindex="-1"
      data-part="exam-heading"
    >
      {{ t('dojo.exam.rules') }}
    </h1>
    <p
      v-if="empty"
      class="rules__muted"
    >
      {{ t('dojo.exam.noQuestions') }}
    </p>
    <div>
      <UiCheckbox
        :model-value="form.enabled"
        :label="t(`dojo.exam.enabled.${subject}`)"
        data-part="exam-enabled"
        @update:model-value="change({ enabled: $event })"
      />
      <p class="rules__muted">
        {{ hint }}
      </p>
    </div>
    <div class="rules__numbers">
      <UiInput
        :model-value="form.passMark"
        type="number"
        :label="t('dojo.exam.passMark')"
        :hint="needed"
        :error="faults.passMark && t('dojo.exam.reasons.passMark')"
        :control-attrs="{ min: '1', max: '100', step: '1', inputmode: 'numeric' }"
        data-part="exam-pass-mark"
        @update:model-value="change({ passMark: $event })"
      />
      <UiInput
        :model-value="form.attemptsPerDay"
        type="number"
        :label="t('dojo.exam.attemptsPerDay')"
        :hint="t('dojo.exam.attemptsHint')"
        :error="faults.attemptsPerDay && t('dojo.exam.reasons.attemptsPerDay', { max: n(MAX_ATTEMPTS_PER_DAY) })"
        :control-attrs="{ min: '1', max: String(MAX_ATTEMPTS_PER_DAY), step: '1', inputmode: 'numeric' }"
        data-part="exam-attempts"
        @update:model-value="change({ attemptsPerDay: $event })"
      />
    </div>
    <UiCheckbox
      :model-value="form.shuffled"
      :label="t('dojo.exam.shuffled')"
      data-part="exam-shuffled"
      @update:model-value="change({ shuffled: $event })"
    />
    <CertificateOption
      v-if="subject === 'article'"
      :model-value="form.certificate"
      :academy-name="academyName"
      @update:model-value="change({ certificate: $event })"
    />
  </section>
</template>

<style scoped>
.rules {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.rules h1,
.rules p {
  margin: 0;
  overflow-wrap: anywhere;
}

.rules h1 {
  font-size: var(--text-lg);
}

.rules__muted {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.rules__numbers {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: var(--space-3) var(--space-4);
  align-items: start;
}
</style>
